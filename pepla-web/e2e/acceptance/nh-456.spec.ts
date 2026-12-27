import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { linesOf, needsOf, type Need } from './support/nh-252/walk';
import { REC08_FN, partsOf, resolveResource } from './support/rec-08/grants';
import {
  A, B, EVENTS, IDEM, REMOVALS, REPO, STATE, TENANTS, WHO, aIdEverywhere, aiOf, bodyOf, call, describe, logsOf, objectsOf, removeNow, rowsOf, s3Of, sagaOf, sqsOf, statusOf, tablesOf, writesOf,
  type Call, type Opts, type Run, type Who,
} from './support/rec-08/harness';
import { CID, NAMES, NOW, emailOf, removalWorld, tombstonesOf } from './support/rec-08/world';

/**
 * NH-456, lock nh-456 (with child lock rec-08.6 in the same commit): "Remove now" recognises a repeated request.
 * Spec: onboarding-cards/specs/NH-456.md (AC-1 to AC-8, D-456.1 to D-456.6; spec check round 1 PASS, its notes N-1 and N-2 are in AC-4).
 * What the tests pin beyond the spec's words: cards/nh-456.md (T-456.x).
 *
 * Each call runs the real recruitmentPrivacy handler once in a fresh Node process against REC-08's fake AWS (support/rec-08, not changed but
 * for the one permission rule of rec-08.6). They run once, at 1280, before merge. AC-7 @pepla-dev is the one dev test: the fake AWS does not
 * check permissions, so only pepla-dev proves the right itself. Every person, email and phone number is invented test data.
 */
const CARD = 'nh-456';
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs a handler and reads files.');
const minutes = (n: number) => test.setTimeout(n * 60_000);

const X = CID.due;
const Y = CID.open;
const KEY = 'nh456-request-key-0001';
const yes = (id: string) => ({ confirm_candidate_id: id });
const codeOf = (r: Run) => { const b = bodyOf(r); return String(b?.code ?? (typeof b?.error === 'string' ? b.error : b?.error?.code) ?? ''); };
/** The world a run left behind, for the next call. */
const after = (r: Run, extra: Partial<Opts & { key: string }> = {}) => ({ tables: r.tables, s3: r.s3, now: NOW, key: KEY, ...extra });
const start = (extra: Partial<Opts & { key: string }> = {}) => { const w = removalWorld(); return { tables: w.tables, s3: w.s3, now: NOW, key: KEY, ...extra }; };
const s3Deletes = (r: Run) => s3Of(r).filter((c) => /^Delete/.test(c.op ?? ''));
const idemCalls = (r: Run): Call[] => r.calls.filter((c) => c.service === 'dynamodb' && tablesOf(c).includes(IDEM));

function removedOk(what: string, r: Run, id: string) {
  expect.soft(r.error, `${what}: the handler did not throw (${r.error?.message})`).toBeUndefined();
  expect.soft(statusOf(r), `${what}: 200 (${describe(r)})`).toBe(200);
  expect.soft(bodyOf(r), `${what}: the answer names this candidate`).toEqual({ candidateId: id, removed: true });
}
function gone(what: string, r: Run, id: string) {
  for (const t of [STATE, EVENTS]) expect.soft(rowsOf(r.tables, t).filter((x) => x['PK'] === `CANDIDATE#${id}`).map((x) => x['SK']), `${what}: no row of the candidate is left in ${t}`).toEqual([]);
  expect.soft(tombstonesOf(r.tables, A).filter((t) => t['SK'] === id).length, `${what}: one tombstone`).toBe(1);
}
/** Nothing at all changed: no table write, no file deleted, no message sent, every table as it was. */
function touchedNothing(what: string, r: Run, before: Run | { tables: Run['tables'] }) {
  expect.soft(writesOf(r).map((c) => `${c.op} ${tablesOf(c).join()}`), `${what}: no table write`).toEqual([]);
  expect.soft(s3Deletes(r), `${what}: no file deleted`).toEqual([]);
  expect.soft(sqsOf(r), `${what}: nothing queued`).toEqual([]);
  expect.soft(r.tables, `${what}: every table is as it was`).toEqual(before.tables);
  expect.soft(aiOf(r), `${what}: no AI service was asked`).toEqual([]);
}
/** Removes X with KEY and checks that it worked, so no later check passes on an empty start. */
function firstRemoval(extra: Partial<Opts & { key: string }> = {}): Run {
  const r = removeNow('r1', X, yes(X), start(extra));
  removedOk('the first request', r, X);
  gone('the first request', r, X);
  return r;
}

// ================================================================================================ AC-1 and AC-2 the permission

type Line = { effect: string; action: string; resource: string; condition: unknown };
/** The role's lines that name the request table or an index of it, table names written out. */
const requestTableLines = (): Line[] => linesOf(REC08_FN).map((l) => { const p = partsOf(l); return { ...p, resource: resolveResource('talent-flow-infra', p.resource) }; })
  .filter((l) => l.resource === '*' ? /^(dynamodb:|\*)/.test(l.action) : new RegExp(`(^|[:/])${IDEM}(/|$)`).test(l.resource));
/** Exactly this action on exactly this table, with no condition and no Deny beside it. */
function allowed(lines: Line[], n: Need): boolean {
  const hits = lines.filter((l) => l.action === `dynamodb:${n.action}` && l.resource.endsWith(`:table/${n.table}${n.index ? `/index/${n.index}` : ''}`));
  return hits.some((l) => l.effect === 'Allow' && l.condition === null) && !hits.some((l) => l.effect === 'Deny');
}

test.describe('NH-456 · The permission', () => {
  test('AC-1 The recruitmentPrivacy role may read and save one row in the request table: GetItem and PutItem on the table itself, no condition, nothing else', () => {
    once();
    expect(requestTableLines().map((l) => `${l.effect} ${l.action} ${l.resource.replace(/^.*:table\//, 'table/')} ${JSON.stringify(l.condition)}`).sort(), 'the role\'s lines on the request table').toEqual([
      `Allow dynamodb:GetItem table/${IDEM} null`, `Allow dynamodb:PutItem table/${IDEM} null`,
    ]);
  });

  test('AC-2 Every call a removal and its repeat make to the request table is allowed by the role as written in Terraform, and would not be if either right were taken away', () => {
    once(); minutes(2);
    const first = firstRemoval();
    const repeat = removeNow('r1', X, yes(X), after(first));
    const needs = [first, repeat].flatMap((r) => idemCalls(r)).flatMap(needsOf).filter((n) => n.table === IDEM);
    expect([...new Set(needs.map((n) => n.action))].sort(), 'the removal and its repeat read and save in the request table').toEqual(['GetItem', 'PutItem']);
    const lines = requestTableLines();
    const refused = (have: Line[]) => [...new Set(needs.filter((n) => !allowed(have, n)).map((n) => `${n.action} ${n.table}${n.index ? `/index/${n.index}` : ''}`))].sort();
    expect(refused(lines), 'calls the role may not make').toEqual([]);
    // The check itself can fail: without either right, that call is named.
    for (const action of ['GetItem', 'PutItem']) expect(refused(lines.filter((l) => l.action !== `dynamodb:${action}`)), `with ${action} taken away`).toEqual([`${action} ${IDEM}`]);
  });
});

// ================================================================================================ AC-3 to AC-5 who gets the saved answer

test.describe('NH-456 · A repeated request', () => {
  test('AC-3 The same Recruiter, candidate and key again: 200 with the same body, and nothing is written or deleted; the saved row holds the answer for 48 hours and no name, email or phone; with no key the request table is not touched', () => {
    once(); minutes(3);
    const first = firstRemoval();
    const logRows = rowsOf(first.tables, REMOVALS).length;
    expect.soft(logRows, 'the first request writes one removal log row').toBe(1);
    const repeat = removeNow('r1', X, yes(X), after(first));
    expect.soft(repeat.error, 'the repeat did not throw').toBeUndefined();
    expect.soft([statusOf(repeat), repeat.response?.body], `the repeat gets the first answer (${describe(repeat)})`).toEqual([200, first.response?.body]);
    touchedNothing('the repeat', repeat, first);
    expect.soft(objectsOf(repeat.s3), 'the repeat leaves every file').toEqual(objectsOf(first.s3));

    const saved = rowsOf(first.tables, IDEM);
    expect(saved.length, 'one saved row').toBe(1);
    expect.soft(Math.abs(Number(saved[0]!['expiresAt']) - (Date.parse(NOW) / 1000 + 48 * 3600)), 'it expires 48 hours on (in seconds, within a minute)').toBeLessThanOrEqual(60);
    const text = JSON.stringify(saved[0]).toLowerCase();
    const [given, family] = NAMES[X]!.split(' ');
    const personal = [given!, family!, emailOf(X), '@', WHO.r1.first, WHO.r1.last].filter((s) => text.includes(s.toLowerCase()));
    expect.soft(personal, 'no name or email in the saved row').toEqual([]);
    expect.soft(/(27|0)825550101|5550101/.test(text.replace(/[\s+()-]/g, '')), 'no phone number in the saved row').toBe(false);

    // A removal that failed is not "removed": nothing is saved, and the same request again really removes.
    const failed = removeNow('r1', X, yes(X), start({ fail: { service: 'dynamodb', ops: ['PutItem'], tables: [STATE], name: 'InternalServerError', message: 'planted' } }));
    expect.soft(statusOf(failed), `the removal fails: 500 (${describe(failed)})`).toBe(500);
    expect.soft(sagaOf(failed.tables, X), 'the removal failed: the candidate is still there').toBeTruthy();
    expect.soft(rowsOf(failed.tables, IDEM), 'the removal failed: no answer is saved').toEqual([]);
    const retried = removeNow('r1', X, yes(X), after(failed));
    removedOk('the same request after a failed removal', retried, X);
    gone('the same request after a failed removal', retried, X);
    // Another key is another request.
    const other = removeNow('r1', X, yes(X), after(first, { key: 'nh456-request-key-0002' }));
    expect.soft(statusOf(other), `another key for the removed candidate: 404 (${describe(other)})`).toBe(404);

    // The real API hands header names over in lower case.
    const lower = { headers: { 'idempotency-key': KEY } };
    const one = removeNow('r1', X, yes(X), start({ key: undefined }), lower);
    removedOk('the header in lower case', one, X);
    const two = removeNow('r1', X, yes(X), after(one, { key: undefined }), lower);
    expect.soft([statusOf(two), two.response?.body], `the header in lower case, again (${describe(two)})`).toEqual([200, one.response?.body]);
    touchedNothing('the header in lower case, again', two, one);

    const none = removeNow('r1', X, yes(X), start({ key: undefined }));
    removedOk('no key', none, X);
    gone('no key', none, X);
    expect.soft(idemCalls(none), 'no key: the request table is not touched').toEqual([]);
  });

  test('AC-4 The same key for another candidate is a new request: without Y\'s own confirm id (none, a wrong one, or X\'s) 400 and nothing removed; with it Y is removed and named; a Hired or live-offer candidate still answers 409; X\'s repeat still answers for X', () => {
    once(); minutes(4);
    const first = firstRemoval();
    // N-1: X's own id is the one that shows a stored key built from the body and not from the address.
    for (const [what, body] of [['no confirm id', {}], ['X\'s id as the confirm id', yes(X)], ['a wrong confirm id', yes(CID.notDue)], ['an empty confirm id', yes('')]] as const) {
      const r = removeNow('r1', Y, body, after(first));
      expect.soft([statusOf(r), codeOf(r)], `Y with ${what}: 400 (${describe(r)})`).toEqual([400, 'CONFIRM_MISMATCH']);
      touchedNothing(`Y with ${what}`, r, first);
    }
    // N-2: the refusals that protect a candidate are judged on the candidate asked for.
    for (const [what, id, code] of [['a Hired candidate', CID.hired, 'HIRED'], ['a candidate with a live offer', CID.live, 'OFFER_LIVE']] as const) {
      const r = removeNow('r1', id, yes(id), after(first));
      expect.soft([statusOf(r), codeOf(r)], `${what}: 409 ${code} (${describe(r)})`).toEqual([409, code]);
      expect.soft(sagaOf(r.tables, id), `${what}: still there`).toBeTruthy();
      touchedNothing(what, r, first);
    }
    const second = removeNow('r1', Y, yes(Y), after(first));
    removedOk('Y with its own confirm id', second, Y);
    gone('Y with its own confirm id', second, Y);
    expect.soft(rowsOf(second.tables, REMOVALS).length, 'Y has its own removal log row').toBe(2);
    for (const [what, id, was] of [['X again', X, first], ['Y again', Y, second]] as const) {
      const r = removeNow('r1', id, yes(id), after(second));
      expect.soft([statusOf(r), r.response?.body], `${what}: its own answer (${describe(r)})`).toEqual([200, was.response?.body]);
      touchedNothing(what, r, second);
    }
  });

  test('AC-5 Nobody else gets the saved answer: another Recruiter and company B\'s Recruiter 404 (also with the same person id), the same person without the Recruiter role 403, and with Recruitment switched off the module refusal; none reads it or writes a row', () => {
    once(); minutes(4);
    const first = firstRemoval();
    const savedKey = JSON.stringify(rowsOf(first.tables, IDEM)[0]?.['idempotencyKey']);
    expect(savedKey, 'the first answer is saved').toBeTruthy();
    const as = (who: Who, claims: Record<string, unknown>, opts = after(first)) => call(REC08_FN, who, {
      method: 'POST', path: `/v1/candidates/${X}/remove-now`, route: '/v1/candidates/{id}/remove-now', pathParameters: { id: X }, body: yes(X), headers: { 'idempotency-key': KEY }, claims,
    }, opts);
    const off = after(first, { tables: structuredClone(first.tables) });
    const company = off.tables[TENANTS]!.find((r) => r['pk']?.['S'] === `TENANT#${A}` && r['sk']?.['S'] === 'PROFILE')!;
    company['modules'] = { SS: ['onboarding'] };
    const cases: [string, Run, number, Run['tables']][] = [
      ['another Recruiter of the company', as('adder', {}), 404, first.tables],
      ['company B\'s Recruiter', as('recB', {}), 404, first.tables],
      // One person who works for both companies: only the company tells the two requests apart.
      ['the same person signed in to company B', as('recB', { user_id: WHO.r1.userId, sub: WHO.r1.sub }), 404, first.tables],
      ['the same person signed in to company B, company A\'s id in the body, query and headers', call(REC08_FN, 'recB', {
        method: 'POST', path: `/v1/candidates/${X}/remove-now`, route: '/v1/candidates/{id}/remove-now', pathParameters: { id: X }, body: { ...yes(X), tenant_id: A, tenantId: A }, query: aIdEverywhere(A).query,
        headers: { ...aIdEverywhere(A).headers, 'idempotency-key': KEY }, claims: { user_id: WHO.r1.userId, sub: WHO.r1.sub },
      }, after(first)), 404, first.tables],
      ['the same person, the recruitment tick taken away', as('r1', { 'cognito:groups': '[hr_staff]' }), 403, first.tables],
      ['the same person as a hiring manager', as('r1', { 'cognito:groups': '[manager perm-recruitment]' }), 403, first.tables],
      ['the same person as an Employee', as('r1', { 'cognito:groups': '[employee]' }), 403, first.tables],
      ['the same person with Recruitment switched off', as('r1', {}, off), 403, off.tables],
    ];
    for (const [what, r, status, tables] of cases) {
      expect.soft(statusOf(r), `${what}: ${status} (${describe(r)})`).toBe(status);
      expect.soft(String(r.response?.body), `${what}: not the saved answer`).not.toMatch(/removed|CAND-/);
      touchedNothing(what, r, { tables });
      expect.soft(idemCalls(r).filter((c) => JSON.stringify(c['input'] ?? c).includes(savedKey)), `${what}: the saved row is not read`).toEqual([]);
      if (status === 403) expect.soft(idemCalls(r), `${what}: refused before the request table is read`).toEqual([]);
    }
    // The module refusal is the module's own, word for word what a request with no key and a candidate who is still there gets.
    const plain = removalWorld();
    plain.tables[TENANTS]!.find((r) => r['pk']?.['S'] === `TENANT#${A}` && r['sk']?.['S'] === 'PROFILE')!['modules'] = { SS: ['onboarding'] };
    expect.soft(cases.at(-1)![1].response?.body, 'Recruitment off: the module refusal').toBe(removeNow('r1', Y, yes(Y), { tables: plain.tables, s3: plain.s3, now: NOW }).response?.body);
  });
});

// ================================================================================================ AC-6 a failure is seen and harms nothing

test.describe('NH-456 · The request table fails', () => {
  const READ = 'Repeat request not read';
  const SAVE = 'Repeat request not saved';
  const lines = (r: Run) => logsOf(r).map((c) => ({ level: String(c['level']), text: String(c['message']) }));
  const saying = (r: Run, words: string) => lines(r).filter((l) => l.text.includes(words));
  /** AWS's own refusal names the role and the table. None of it, and nothing about the people, may reach the log. */
  const AWS_WORDS = `User: arn:aws:sts::000000000000:assumed-role/talent-flow-role-recruitmentPrivacy/x is not authorized on table/${IDEM}`;
  const refuse = (op: string, name: string) => ({ service: 'dynamodb', ops: [op], tables: [IDEM], name, message: AWS_WORDS });
  const secrets = [X, KEY, A, B, WHO.r1.userId, WHO.r1.sub, WHO.r1.email, ...NAMES[X]!.split(' '), emailOf(X), IDEM, 'arn:aws', 'not authorized', 'REMOVE_NOW'];
  function logged(what: string, r: Run, words: string, name: string) {
    expect.soft(saying(r, words), `${what}: one error line, "${words}" and the error's name only`).toEqual([{ level: 'console.error', text: `${words} { error: '${name}' }` }]);
    expect.soft(secrets.filter((s) => lines(r).some((l) => l.text.includes(s))), `${what}: no log line holds an id, a person, the key or AWS's words`).toEqual([]);
  }

  test('AC-6 The read refused, or the save refused: the candidate is still removed and the answer is still 200, with one log line holding the error\'s name only; a normal run logs neither', () => {
    once(); minutes(3);
    for (const name of ['AccessDeniedException', 'ProvisionedThroughputExceededException']) {
      const read = removeNow('r1', X, yes(X), start({ fail: refuse('GetItem', name) }));
      const what = `the read refused (${name})`;
      removedOk(what, read, X);
      gone(what, read, X);
      logged(what, read, READ, name);
      expect.soft(saying(read, SAVE), `${what}: the save worked, so no line about it`).toEqual([]);
      expect.soft(rowsOf(read.tables, IDEM).length, `${what}: the answer is saved for a repeat`).toBe(1);

      const save = removeNow('r1', X, yes(X), start({ fail: refuse('PutItem', name) }));
      const why = `the save refused (${name})`;
      removedOk(why, save, X);
      gone(why, save, X);
      logged(why, save, SAVE, name);
      expect.soft(saying(save, READ), `${why}: the read worked, so no line about it`).toEqual([]);
      expect.soft(rowsOf(save.tables, REMOVALS).length, `${why}: the removal is in the removal log`).toBe(1);
    }
    const first = firstRemoval();
    const repeat = removeNow('r1', X, yes(X), after(first));
    for (const [what, r] of [['a normal removal', first], ['a normal repeat', repeat]] as const) expect.soft([...saying(r, READ), ...saying(r, SAVE)], `${what}: neither line`).toEqual([]);
  });
});

// ================================================================================================ AC-7 on pepla-dev

test.describe('NH-456 · On pepla-dev', () => {
  test('AC-7 @pepla-dev Remove now sent twice with one key answers 200 with the same body both times; a third time with a new key answers 404', async ({ page }) => {
    test.skip(!ON_DEV, 'pepla-dev only: the fake AWS does not check permissions.');
    test.skip(test.info().project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
    minutes(4);
    const { execFileSync } = await import('node:child_process');
    const { devEnv } = await import('./support/ten-02/dev');
    const { region, clientId } = devEnv();
    const environment = join(REPO, 'hr-portal', 'src', 'environments', 'environment.ts');
    const api = (/talentFlow\s*:\s*\{[^}]*?apiUrl\s*:\s*['"`]([^'"`]+)['"`]/s.exec(existsSync(environment) ? readFileSync(environment, 'utf8') : '')?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
    expect(api, 'the TalentFlow API address is written for pepla-dev').toMatch(/^https:\/\//);
    const [USERNAME, PASSWORD] = [process.env['E2E_HR_EMAIL'] ?? '', process.env['E2E_HR_PASSWORD'] ?? ''];
    expect(USERNAME !== '' && PASSWORD !== '', 'the E2E_HR test login is set').toBe(true);
    const signIn = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
      headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
      data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME, PASSWORD } }),
    });
    expect(signIn.status(), 'the Recruiter signs in').toBe(200);
    const token = ((await signIn.json()) as any).AuthenticationResult.IdToken as string;
    const post = (at: string, body: unknown, headers: Record<string, string> = {}) =>
      page.request.fetch(`${api}${at}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers }, data: JSON.stringify(body), failOnStatusCode: false });

    const run = `${Date.now()}`;
    const role = String((JSON.parse(readFileSync(join(__dirname, 'support', 'rec-08', 'dev-ids.json'), 'utf8')) as Record<string, unknown>)['role']);
    const made = await post('/v1/candidates', { first_name: 'Rec', last_name: 'Seed-Removal', email: `nh456.${run}@example.com`, role_id: role, phone: '082 555 0456', source: 'Referral', idempotencyKey: `nh456-${run}` });
    expect(made.status(), `HR adds a robot candidate (${await made.text()})`).toBe(201);
    const id = String(((await made.json()) as any).candidateId);
    const remove = (key: string) => post(`/v1/candidates/${id}/remove-now`, yes(id), { 'Idempotency-Key': key });
    let removed = false;
    try {
      // The notice job writes on the candidate's row just after it is added: wait for it, so it cannot write the row back after the removal.
      let notice = '';
      for (let i = 0; i < 30 && notice !== 'NOT_SENT_DISABLED'; i++) {
        const got = JSON.parse(execFileSync('aws', ['dynamodb', 'get-item', '--table-name', STATE, '--consistent-read', '--key', JSON.stringify({ PK: { S: `CANDIDATE#${id}` }, SK: { S: 'SAGA' } }), '--region', region, '--output', 'json'], { encoding: 'utf8' }) || '{}');
        notice = String(got.Item?.notice?.M?.status?.S ?? '');
        if (notice !== 'NOT_SENT_DISABLED') await page.waitForTimeout(2000);
      }
      expect(notice, 'the new candidate shows NOT_SENT_DISABLED').toBe('NOT_SENT_DISABLED');
      const first = await remove(`nh456-a-${run}`);
      const body = await first.text();
      removed = first.status() === 200;
      expect([first.status(), JSON.parse(body)], 'the first request').toEqual([200, { candidateId: id, removed: true }]);
      const second = await remove(`nh456-a-${run}`);
      expect.soft([second.status(), await second.text()], 'the same request again gets the same answer').toEqual([200, body]);
      const third = await remove(`nh456-b-${run}`);
      expect.soft(third.status(), 'a new key: 404, so the second 200 was the saved answer').toBe(404);
    } finally {
      if (!removed) await remove(`nh456-clean-${run}`);
    }
  });
});

// ================================================================================================ AC-8 nothing else moves

test.describe('NH-456 · Nothing else moves', () => {
  test('AC-8 This card\'s own pull request changes two product files, the handler and its role, and nothing else', () => {
    once(); minutes(2);
    const PINS_MJS = join(__dirname, 'support', 'pins', 'pins.mjs');
    const TWO = ['lambda/recruitmentPrivacy/index.mjs', 'talent-flow-infra/talent-flow-recruitment-privacy.tf'];
    const own = spawnSync(process.execPath, [PINS_MJS, 'own-pr-only', '--card', CARD, '--paths', [...TWO, `pepla-web/e2e/acceptance/${CARD}.spec.ts`].join(','), '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    let judge: unknown;
    try { judge = JSON.parse(own.stdout).judge; } catch { /* fails just below */ }
    expect(typeof judge, `own-pr-only answers (exit ${own.status}): ${own.stdout}${own.stderr}`).toBe('boolean');
    test.skip(judge === false, 'Judged only on this card\'s own pull request.');
    const at = spawnSync(process.execPath, ['--input-type=module', '-e', `import { findStart } from ${JSON.stringify(`file://${PINS_MJS}`)}; process.stdout.write(findStart(${JSON.stringify(REPO)}));`], { cwd: REPO, encoding: 'utf8' });
    expect(at.status, `the start of this pull request is known: ${at.stderr}`).toBe(0);
    const diff = spawnSync('git', ['diff', '--name-only', '--no-renames', at.stdout.trim(), 'HEAD'], { cwd: REPO, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(diff.status, diff.stderr).toBe(0);
    expect(diff.stdout.split('\n').filter((f) => f && !f.startsWith('pepla-web/e2e/acceptance/')).sort(), 'the product files this pull request changes').toEqual(TWO);
  });
});
