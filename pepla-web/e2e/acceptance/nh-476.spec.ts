import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { attributes } from './support/infra-harness';
import { resourcesOf, valueOf } from './support/rec-04/iam';
import { C } from './support/rec-04/callers';
import { awsOf, changedRows } from './support/rec-04/roles';
import { bodyOf, describe, statusOf, type Caller } from './support/rec-04/world';
import * as r15 from './support/rec-15/world';
import * as r08 from './support/rec-08/harness';
import { CID, NOW as NOW_08, removalWorld, tombstonesOf } from './support/rec-08/world';
import * as r10 from './support/rec-10/harness';
import { nested } from './support/ten-01/tf';

/**
 * NH-476, lock nh-476 (with child locks rec-15b.10 and ten-06.3 in the same commit): the saved answer of "add a candidate" expires after
 * 48 hours, and answers only the person who asked, for an add only.
 * Spec: onboarding-cards/specs/NH-476.md (AC-1 to AC-6, D-476.1 to D-476.5; spec check round 1 PASS, its notes N-1 and N-2 are followed here).
 * What the tests pin beyond the spec's words: cards/nh-476.md (T-476.x).
 *
 * Each call runs a real handler once in a fresh Node process against a stand-in for AWS that older cards already use, not changed here:
 * REC-15's for the adds (its candidate ids follow the clock, so two adds in one world work), REC-08's for "Remove now" and REC-10's for an
 * approved proposal. They run once, at 1280, before merge. There is no pepla-dev test: no permission changes, and AWS's own deletion takes too
 * long to wait for. Every person, email and phone number is invented test data.
 */
const CARD = 'nh-476';
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs a handler and reads files.');
const minutes = (n: number) => test.setTimeout(n * 60_000);

const { A, B, R, SUB, TABLE } = r15;
const IDEM = 'talent-flow-idempotency-keys';
const HOURS_48 = 48 * 3600;

// ------------------------------------------------------------------------------------------------ adds on REC-15's stand-in

type Run = r15.Run;
type Tables = r15.Tables;
const PERSON = { first_name: 'Thandeka', last_name: 'Mahlaba', email: 'thandeka.mahlaba@example.test', role_id: R.fleet };
const OTHER = { first_name: 'Sizani', last_name: 'Khoza', email: 'sizani.khoza@example.test', role_id: R.warehouse };
const KEY = 'nh476-request-key-0001';
/** Each add has its own time, a whole number of seconds after NOW: the stand-in makes candidate ids from the clock. */
let adds = 0;
const timeOf = new WeakMap<Run, number>();
function add(who: Caller, body: unknown, t: Tables, o: { key?: string; fail?: r15.Failure } = {}): Run {
  const now = Date.parse(r15.NOW) + ++adds * 1000;
  const r = r15.runRoute('createCandidate', 'POST /v1/candidates', who, { body, headers: { 'Idempotency-Key': o.key ?? KEY } }, t, { now: new Date(now).toISOString(), ...(o.fail ? { fail: o.fail } : {}) });
  timeOf.set(r, now / 1000);
  return r;
}
const sagas = (t: Tables) => r15.rowsOf(t, TABLE.state).filter((x) => x['SK'] === 'SAGA').map((x) => String(x['candidateId']));
const newIds = (before: Tables, r: Run) => sagas(r.tables).filter((id) => !sagas(before).includes(id));
/** The items an add wrote to the request table, as DynamoDB stores them, in order. */
const savedItems = (r: Run): Record<string, any>[] => (awsOf(r) as any[]).filter((c) => c.service === 'dynamodb' && c.op !== 'GetItem' && JSON.stringify(c.input ?? {}).includes(IDEM)).map((c) => c.input?.Item ?? { op: { S: c.op } });
const statusesOf = (items: Record<string, any>[]) => items.map((i) => i['status']?.S);

/** What is wrong with the expiry `field` of a stored item, in words. Empty when it is a whole number of seconds, 48 hours on from `at`. */
function expiryFaults(item: Record<string, any>, field: string, at: number): string[] {
  const v = item[field];
  if (v === undefined) return [`${field} is missing`];
  if (typeof v.N !== 'string') return [`${field} is not a number: ${JSON.stringify(v)}`];
  if (!/^\d+$/.test(v.N)) return [`${field} is not whole seconds: ${v.N}`];
  return Math.abs(Number(v.N) - (at + HOURS_48)) <= 60 ? [] : [`${field} is ${Number(v.N) - at} seconds on, not ${HOURS_48}`];
}

/** An add that works, one that fails when the candidate is saved, and the same request again after that failure. */
function threeAdds() {
  const t = r15.world();
  const good = add(C.recruiter, PERSON, t);
  expect(statusOf(good), `a good add: 201 (${describe(good)})`).toBe(201);
  const failed = add(C.recruiter, PERSON, t, { fail: { service: 'dynamodb', ops: ['PutItem'], nth: 2, name: 'InternalServerError', message: 'planted' } });
  expect(statusOf(failed), `saving the candidate fails: 500 (${describe(failed)})`).toBe(500);
  expect(newIds(t, failed), 'saving the candidate fails: no candidate').toEqual([]);
  const retried = add(C.recruiter, PERSON, failed.tables);
  expect(statusOf(retried), `the same request after the failure: 201 (${describe(retried)})`).toBe(201);
  const runs: [string, Run, string[]][] = [
    ['a good add', good, ['IN_PROGRESS', 'COMPLETED']], ['saving the candidate fails', failed, ['IN_PROGRESS', 'FAILED']], ['the same request after the failure', retried, ['IN_PROGRESS', 'COMPLETED']],
  ];
  for (const [what, r, statuses] of runs) expect(statusesOf(savedItems(r)), `${what}: the rows it writes to the request table`).toEqual(statuses);
  return runs;
}

// ================================================================================================ AC-1 and AC-2 the saved row expires

test.describe('NH-476 · The saved answer expires', () => {
  test('AC-1 Every row an add writes to the request table (in progress, finished and failed) has expiresAt, whole seconds, 48 hours on, and no ttl', () => {
    once(); minutes(2);
    for (const [what, r] of threeAdds()) {
      for (const item of savedItems(r)) {
        const row = `${what}, the ${item['status']?.S} row`;
        expect.soft(expiryFaults(item, 'expiresAt', timeOf.get(r)!), `${row}: expiresAt`).toEqual([]);
        expect.soft(Object.keys(item).filter((k) => /^ttl$/i.test(k)), `${row}: no ttl`).toEqual([]);
      }
    }
    // The check itself can fail.
    const at = 1_700_000_000;
    for (const v of [{ N: String((at + HOURS_48) * 1000) }, { S: String(at + HOURS_48) }, { N: String(at + 24 * 3600) }, { N: `${at + HOURS_48}.5` }, undefined]) {
      expect(expiryFaults({ expiresAt: v }, 'expiresAt', at), `a planted ${JSON.stringify(v)} is a fault`).toHaveLength(1);
    }
    expect(expiryFaults({ expiresAt: { N: String(at + HOURS_48) } }, 'expiresAt', at), 'a right one is not').toEqual([]);
  });

  test('AC-2 The expiry is in the field the request table deletes rows by, as its Terraform block names it', () => {
    once(); minutes(2);
    const tables = resourcesOf('talent-flow-infra', 'aws_dynamodb_table').filter((b) => valueOf('talent-flow-infra', attributes(b.body).get('name')) === IDEM);
    expect(tables, `one table named ${IDEM}`).toHaveLength(1);
    const ttl = nested(tables[0]!.body, 'ttl');
    expect(ttl, 'it has one ttl block').toHaveLength(1);
    const said = (name: string) => new RegExp(`\\b${name}\\s*=\\s*"?([\\w-]+)"?`).exec(ttl[0]!)?.[1] ?? '';
    expect(said('enabled'), 'deletion by expiry is on').toBe('true');
    const field = said('attribute_name');
    expect(field, 'the block names a field').not.toBe('');
    for (const [what, r] of threeAdds()) {
      for (const item of savedItems(r)) expect.soft(expiryFaults(item, field, timeOf.get(r)!), `${what}, the ${item['status']?.S} row: ${field}`).toEqual([]);
    }
  });
});

// ================================================================================================ AC-3 to AC-5 whose answer it is

test.describe('NH-476 · Whose answer it is', () => {
  test('AC-3 The same Recruiter with the same key gets 200 and the same body, nothing is written and no event is sent; an approved proposal run again names the same candidate and adds no second one', () => {
    once(); minutes(2);
    const t = r15.world();
    const first = add(C.recruiter, PERSON, t);
    expect(statusOf(first), `the first request: 201 (${describe(first)})`).toBe(201);
    expect(newIds(t, first), 'the first request adds the candidate it names').toEqual([bodyOf(first)?.candidateId]);
    const again = add(C.recruiter, PERSON, first.tables);
    expect.soft([statusOf(again), bodyOf(again)], `the repeat: 200 and the first answer (${describe(again)})`).toEqual([200, bodyOf(first)]);
    expect.soft(changedRows(first.tables, again.tables), 'the repeat changes no row').toEqual([]);
    expect.soft((awsOf(again) as any[]).filter((c) => c.service === 'events' || /Put|Update|Delete|Write/.test(c.op)).map((c) => `${c.service} ${c.op}`), 'the repeat writes nothing and sends no event').toEqual([]);
    // Another key of the same Recruiter is another request.
    const other = add(C.recruiter, OTHER, first.tables, { key: 'nh476-request-key-0002' });
    expect.soft(statusOf(other), `another key: 201 (${describe(other)})`).toBe(201);

    // The other caller of the same code: an approved Ask Batsi proposal. Its id is the key and the approver is the person.
    const id = 'act-nh476-add-0001';
    const proposal = r10.proposal({
      id, type: 'ADD_CANDIDATE', params: { first_name: 'Lindiwe', last_name: 'Nkosi', email: 'lindiwe.nkosi@mail.example', role_id: r10.ROLE.a, source: 'Referral' }, candidateName: 'Lindiwe Nkosi',
      status: 'APPROVED', run: 'RUNNING', approvedBy: r10.WHO.r2.email,
    });
    const payload = { action_id: id, tenant_id: r10.A, claims: r10.claimsOf('r2') };
    const added = (tables: r10.Tables) => r10.rowsOf(tables, r10.STATE).filter((x) => x['SK'] === 'SAGA' && x['firstName'] === 'Lindiwe').map((x) => x['candidateId']);
    const ran = r10.runDirect(payload, r10.withRows([proposal]));
    expect(ran.response?.run_status, `the approved proposal runs (${JSON.stringify(ran.response ?? ran.error)})`).toBe('RAN');
    expect(added(ran.tables), 'it adds the one candidate it names').toEqual([ran.response?.result_ref?.id]);
    const reran = r10.runDirect(payload, ran.tables);
    expect.soft(reran.response, 'the same proposal run again gives the same answer').toEqual(ran.response);
    expect.soft(added(reran.tables), 'and there is still one candidate').toEqual(added(ran.tables));
    expect.soft([...r10.writesOf(reran).map((c) => `${c.op} ${r10.tablesOf(c).join()}`), ...r10.publishedOf(reran).map((c) => c['detailType'])], 'the second run writes nothing and sends no event').toEqual([]);
  });

  test('AC-4 The same key from a colleague, from company B, or from the same person signed in to company B is a new request: 201, their own candidate, nothing of the first answer; a request of mine still running does not hold theirs; everyone\'s repeat gets their own answer', () => {
    once(); minutes(4);
    const t = r15.world();
    const mine = add(C.recruiter, PERSON, t);
    expect(statusOf(mine), `my add: 201 (${describe(mine)})`).toBe(201);
    const myId = String(bodyOf(mine)?.candidateId);
    // The same row, as it is while my request is still running.
    const running = structuredClone(mine.tables);
    expect(running[IDEM], 'my add leaves one saved row').toHaveLength(1);
    running[IDEM]![0]!['status'] = { S: 'IN_PROGRESS' };
    delete running[IDEM]![0]!['answer'];
    expect(statusOf(add(C.recruiter, PERSON, running)), 'mine again while it runs: 409, so the row is really held').toBe(409);

    const bBody = { ...OTHER, role_id: R.b };
    const others: [string, Caller, typeof OTHER, string][] = [
      ['a second Recruiter of my company', C.recruiter2, OTHER, A], ['company B\'s Recruiter', C.recruiterB, bBody, B],
      // One person who works for both companies: only the company tells the two requests apart.
      ['me, signed in to company B', { ...C.recruiter, name: 'The Recruiter of A signed in to B', company: 'B' }, bBody, B],
    ];
    for (const [what, who, body, company] of others) {
      for (const [when, tables] of [['after my add', mine.tables], ['while my add runs', running]] as const) {
        const r = add(who, body, tables);
        const said = `${what}, ${when}`;
        expect.soft(statusOf(r), `${said}: 201 (${describe(r)})`).toBe(201);
        const id = String(bodyOf(r)?.candidateId);
        expect.soft(newIds(tables, r), `${said}: one new candidate, the one it names`).toEqual([id]);
        const row = r15.rowsOf(r.tables, TABLE.state).find((x) => x['SK'] === 'SAGA' && x['candidateId'] === id) ?? {};
        expect.soft([row['tenant_id'], row['added_by'], row['firstName'], row['role_id']], `${said}: the company's own, added by this person, as sent`).toEqual([company, who.sub, body.first_name, body.role_id]);
        expect.soft([myId, PERSON.first_name, PERSON.last_name, PERSON.email].filter((x) => String(r.response?.body).includes(x)), `${said}: nothing of my answer`).toEqual([]);
        expect.soft((r.tables[IDEM] ?? []).filter((x) => JSON.stringify(x) === JSON.stringify(tables[IDEM]![0])), `${said}: my saved row is as it was`).toHaveLength(1);
        const theirs = add(who, body, r.tables);
        expect.soft([statusOf(theirs), bodyOf(theirs)], `${said}, sent again: 200 and their own answer`).toEqual([200, bodyOf(r)]);
        expect.soft(newIds(r.tables, theirs), `${said}, sent again: no second candidate`).toEqual([]);
        if (when !== 'after my add') continue;
        const back = add(C.recruiter, PERSON, r.tables);
        expect.soft([statusOf(back), bodyOf(back)], `my repeat after ${what}: 200 and my own answer`).toEqual([200, bodyOf(mine)]);
      }
    }
    // An answer saved before this card, under the old key (no action word, no person), answers nobody (D-476.4).
    const old = structuredClone(mine.tables);
    old[IDEM]![0]!['idempotencyKey'] = { S: `TENANT#${A}#${KEY}` };
    for (const [what, who, body] of [['a second Recruiter of my company', C.recruiter2, OTHER], ['me', C.recruiter, PERSON]] as const) {
      const r = add(who, body, old);
      expect.soft(statusOf(r), `${what}, with an answer saved under the old key: 201 (${describe(r)})`).toBe(201);
      expect.soft(newIds(old, r), `${what}, with an answer saved under the old key: one new candidate, the one it names`).toEqual([String(bodyOf(r)?.candidateId)]);
      expect.soft(String(r.response?.body).includes(myId), `${what}, with an answer saved under the old key: nothing of it`).toBe(false);
    }
    expect(SUB.recA, 'the two Recruiters of my company are two people').not.toBe(C.recruiter2.sub);
  });

  test('AC-5 An add sent with a key spelled like a colleague\'s stored "Remove now" key does not answer for that removal: the candidate is removed and named, the repeat gets the saved answer, and a saved removal does not answer for an add', () => {
    once(); minutes(3);
    const X = CID.due;
    const REMOVE = 'nh476-removal-key-0001';
    const yes = { confirm_candidate_id: X };
    const w = removalWorld();
    const start = { tables: w.tables, s3: w.s3, now: NOW_08 };
    const after = (r: r08.Run) => ({ tables: r.tables, s3: r.s3, now: NOW_08 });
    const gone = (what: string, r: r08.Run) => {
      expect.soft(r08.statusOf(r), `${what}: 200 (${r08.describe(r)})`).toBe(200);
      expect.soft(r08.bodyOf(r), `${what}: the answer names this candidate`).toEqual({ candidateId: X, removed: true });
      expect.soft(r08.rowsOf(r.tables, r08.STATE).filter((x) => x['PK'] === `CANDIDATE#${X}`).map((x) => x['SK']), `${what}: no row of the candidate is left`).toEqual([]);
      expect.soft(tombstonesOf(r.tables, r08.A).filter((x) => x['SK'] === X).length, `${what}: one tombstone`).toBe(1);
    };
    // How a removal's key is stored is read from a real removal in a world of its own, never spelled out here.
    const plain = r08.removeNow('r1', X, yes, { ...start, key: REMOVE });
    gone('a removal with nothing planted', plain);
    const stored = r08.rowsOf(plain.tables, r08.IDEM).map((x) => String(x['idempotencyKey']));
    expect(stored, 'it saves one answer').toHaveLength(1);
    expect(stored[0]!.startsWith(`TENANT#${r08.A}#`) && stored[0]!.includes(X), 'under the company and the candidate').toBe(true);
    const spelled = stored[0]!.slice(`TENANT#${r08.A}#`.length);

    const plant = (opts: r08.Opts, key: string) => r08.call('createCandidate', 'adder', {
      method: 'POST', path: '/v1/candidates', body: { first_name: 'Planted', last_name: 'Person', email: 'planted.person@mail.example', role_id: r08.ROLE.a }, headers: { 'idempotency-key': key },
    }, opts);
    for (const [what, key] of [['the part after the company', spelled], ['the whole stored key', stored[0]!], ['the removal\'s own request key', REMOVE]] as const) {
      const planted = plant(start, key);
      expect(r08.statusOf(planted), `the colleague's add with ${what} works: 201 (${r08.describe(planted)})`).toBe(201);
      expect(r08.sagaOf(planted.tables, X), 'the candidate is still there').toBeTruthy();
      const removed = r08.removeNow('r1', X, yes, { ...after(planted), key: REMOVE });
      gone(`"Remove now" after an add with ${what}`, removed);
      const repeat = r08.removeNow('r1', X, yes, { ...after(removed), key: REMOVE });
      expect.soft([r08.statusOf(repeat), repeat.response?.body], `the removal's repeat after an add with ${what}: its saved answer (${r08.describe(repeat)})`).toEqual([200, removed.response?.body]);
      expect.soft(r08.writesOf(repeat), 'the repeat writes nothing').toEqual([]);
    }
    // The other way round: the saved removal neither answers nor blocks an add.
    const later = plant(after(plain), spelled);
    expect.soft(r08.statusOf(later), `an add with a saved removal's key: 201 (${r08.describe(later)})`).toBe(201);
    expect.soft(String(later.response?.body), 'and nothing of the removal').not.toMatch(new RegExp(`removed|${X}`));
  });
});

// ================================================================================================ AC-6 nothing else moves

test.describe('NH-476 · Nothing else moves', () => {
  test('AC-6 This card\'s own pull request changes one product file, the shared add', () => {
    once(); minutes(2);
    const REPO = r08.REPO;
    const PINS_MJS = join(__dirname, 'support', 'pins', 'pins.mjs');
    const ONE = ['lambda/shared/recruitment-actions/add-candidate.mjs'];
    const own = spawnSync(process.execPath, [PINS_MJS, 'own-pr-only', '--card', CARD, '--paths', [...ONE, `pepla-web/e2e/acceptance/${CARD}.spec.ts`].join(','), '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    let judge: unknown;
    try { judge = JSON.parse(own.stdout).judge; } catch { /* fails just below */ }
    expect(typeof judge, `own-pr-only answers (exit ${own.status}): ${own.stdout}${own.stderr}`).toBe('boolean');
    test.skip(judge === false, 'Judged only on this card\'s own pull request.');
    const at = spawnSync(process.execPath, ['--input-type=module', '-e', `import { findStart } from ${JSON.stringify(`file://${PINS_MJS}`)}; process.stdout.write(findStart(${JSON.stringify(REPO)}));`], { cwd: REPO, encoding: 'utf8' });
    expect(at.status, `the start of this pull request is known: ${at.stderr}`).toBe(0);
    const diff = spawnSync('git', ['diff', '--name-only', '--no-renames', at.stdout.trim(), 'HEAD'], { cwd: REPO, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    expect(diff.status, diff.stderr).toBe(0);
    expect(diff.stdout.split('\n').filter((f) => f && !f.startsWith('pepla-web/e2e/acceptance/')).sort(), 'the product files this pull request changes').toEqual(ONE);
  });
});
