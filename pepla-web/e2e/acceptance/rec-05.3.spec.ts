import { ON_DEV, expect, test } from './support/fixtures';
import {
  A, B, C, FORGED_HEADERS, FORGED_QUERY, K, PERSON_IDS, R, S3_EMPTY, TABLE, act, answer, at, bodyOf, create, dbOf, describe, isModulesRead, keysDeep, list, ok,
  poolUsers, statusOf, withRecruitmentOff, world, type Caller, type Opts, type Run, type Tables,
} from './support/rec-05/world';

/**
 * REC-05.3 · Approvers see that an offer is waiting for them (Jira NH-327, amber). Child lock acceptance-lock/rec-05.3.
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-327.md (rules 1 to 7, AC-1 to AC-12), checked in NH-327-spec-check-r1.md and
 * -r2.md. Notes and the test writer's choices: cards/rec-05.3.md. This file holds the Lambda lines AC-1 to AC-3; the screen lines are
 * in rec-ui-04.3.spec.ts. Locked lines that move: rec-05.spec.ts AC-12's allowed extra key (drafted_by_me), and rec-ui-04.2.spec.ts
 * AC-14.1's click on the Offers entry (by its label: the entry now carries a number). See cards/rec-05.3.md.
 *
 * It runs the real lambda/manageOffers in a fresh Node process each call against REC-05's fake AWS and world
 * (support/rec-05/world.ts), which it reads and does not change. Offers are made through the routes only. Nothing here has a
 * screen width: each test runs once, at 1280. Nothing calls AWS or any AI.
 *
 * Pinned by the test writer where the spec is silent (each in cards/rec-05.3.md):
 *  - D-T-5.3.1 `drafted_by_me` is the JSON boolean true or false on every row (never missing, null, a string or 0/1).
 *  - D-T-5.3.2 The list rows' other keys are exactly REC-05 AC-12's: the six row fields, and approver_name when set.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const FORBIDDEN = { error: 'Forbidden' };
const ROW_FIELDS = ['offer_id', 'candidate_id', 'candidate_name', 'role_title', 'state', 'expires_at'];
const SALARY = 412000;
const body = (candidate: string) => ({ candidate_id: candidate, salary: SALARY, start_date: '2027-01-04', expiry_date: '2026-12-10' });
/** Company A named in every header and query parameter a handler might wrongly read the company from (for B's callers). */
const FORGED_HEADERS_A: Record<string, string> = Object.fromEntries(Object.keys(FORGED_HEADERS).map((k) => [k, A]));
const FORGED_QUERY_A: Record<string, string> = Object.fromEntries(Object.keys(FORGED_QUERY).map((k) => [k, A]));

type Goal = 'DRAFT' | 'WAITING_APPROVAL' | 'APPROVED' | 'SENT';
/** Who drafts what, and how far it goes. Each drafted ten seconds after the one before (so newest first is the reverse). */
const PLAN: Array<{ key: string; candidate: string; drafter: Caller; approver: Caller; goal: Goal }> = [
  { key: 'recWaiting', candidate: K.a[0]!, drafter: C.recA, approver: C.apprA, goal: 'WAITING_APPROVAL' },
  { key: 'recDraft', candidate: K.a[1]!, drafter: C.recA, approver: C.apprA, goal: 'DRAFT' },
  { key: 'recApproved', candidate: K.a[2]!, drafter: C.recA, approver: C.apprA, goal: 'APPROVED' },
  { key: 'rec2Waiting', candidate: K.a[3]!, drafter: C.rec2A, approver: C.apprA, goal: 'WAITING_APPROVAL' },
  { key: 'rec2Sent', candidate: K.a[4]!, drafter: C.rec2A, approver: C.bothA, goal: 'SENT' },
  { key: 'bothWaiting', candidate: K.a[5]!, drafter: C.bothA, approver: C.apprA, goal: 'WAITING_APPROVAL' },
  { key: 'bWaiting', candidate: K.b[0]!, drafter: C.recB, approver: C.apprB, goal: 'WAITING_APPROVAL' },
  { key: 'bApproved', candidate: K.b[1]!, drafter: C.recB, approver: C.apprB, goal: 'APPROVED' },
];
type Made = { t: Tables; id: Record<string, string>; drafter: Record<string, string>; company: Record<string, string>; goal: Record<string, Goal> };
let cache: Made | undefined;
function made(): Made {
  if (cache) return cache;
  let t = world();
  const id: Record<string, string> = {}, drafter: Record<string, string> = {}, company: Record<string, string> = {}, goal: Record<string, Goal> = {};
  PLAN.forEach((p, i) => {
    const n = i * 10;
    const step = (what: string, r: Run) => { expect(ok(r), `${p.key}: ${what} (${describe(r)})`).toBe(true); t = r.tables; return r; };
    const c = step('draft', create(p.drafter, body(p.candidate), t, { now: at(n) }));
    const offer = bodyOf(c).offer_id as string;
    let v = bodyOf(c).version as number;
    if (p.goal !== 'DRAFT') v = bodyOf(step('submit', act(R.submit, p.drafter, offer, {}, t, { now: at(n + 1) }))).version;
    if (p.goal === 'APPROVED' || p.goal === 'SENT') step('approve', act(R.approve, p.approver, offer, { version: v }, t, { now: at(n + 2) }));
    if (p.goal === 'SENT') step('send', act(R.send, p.drafter, offer, {}, t, { now: at(n + 3) }));
    id[p.key] = offer; drafter[p.key] = p.drafter.sub; company[p.key] = p.candidate.includes('REC05B') ? B : A; goal[p.key] = p.goal;
  });
  cache = { t, id, drafter, company, goal };
  return cache;
}
const opts = (n: number, o: Opts = {}): Opts => ({ ...o, now: at(500 + n), extra: { s3: S3_EMPTY, cognito: { users: poolUsers() }, ...(o.extra ?? {}) } });
const rowsOf = (r: Run) => ((bodyOf(r)?.offers ?? []) as Array<Record<string, unknown>>);
const idsOf = (r: Run) => rowsOf(r).map((x) => x['offer_id'] as string);
/** Newest first: the reverse of the plan, for the keys given. */
const newest = (m: Made, keys: string[]) => PLAN.map((p) => p.key).filter((k) => keys.includes(k)).reverse().map((k) => m.id[k]!);
const keyOf = (m: Made, offerId: string) => Object.keys(m.id).find((k) => m.id[k] === offerId) ?? offerId;
/** What `drafted_by_me` must be on each row for this caller: true exactly on the offers this person drafted. */
const mine = (m: Made, who: Caller, r: Run) => Object.fromEntries(rowsOf(r).map((x) => [keyOf(m, x['offer_id'] as string), m.drafter[keyOf(m, x['offer_id'] as string)] === who.sub]));
const flags = (m: Made, r: Run) => Object.fromEntries(rowsOf(r).map((x) => [keyOf(m, x['offer_id'] as string), x['drafted_by_me']]));
const A_KEYS = ['recWaiting', 'recDraft', 'recApproved', 'rec2Waiting', 'rec2Sent', 'bothWaiting'];
const A_SUBMITTED = A_KEYS.filter((k) => k !== 'recDraft');
const B_KEYS = ['bWaiting', 'bApproved'];

test.describe('REC-05.3 Approvers see that an offer is waiting for them (Lambda)', () => {
  test('AC-1 Each row says whether you drafted it: drafted_by_me true exactly on your own drafts, false on the rest; the row keeps its fields; order, paging, filters, one Query and the 403s as in REC-05 AC-12', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(400_000);
    const m = made();
    // Every caller who may read the list, and what they see.
    for (const [who, keys] of [[C.recA, A_KEYS], [C.rec2A, A_KEYS], [C.bothA, A_KEYS], [C.apprA, A_SUBMITTED]] as const) {
      const r = list(who, {}, m.t, opts(1));
      expect(statusOf(r), `${who.name} reads the list (${describe(r)})`).toBe(200);
      expect.soft(idsOf(r), `${who.name}: the same rows, newest first, as REC-05 AC-12`).toEqual(newest(m, [...keys]));
      expect.soft(flags(m, r), `${who.name}: drafted_by_me true exactly on the offers they drafted`).toEqual(mine(m, who, r));
      for (const x of rowsOf(r)) {
        const extra = Object.keys(x).filter((k) => !ROW_FIELDS.includes(k) && k !== 'approver_name' && k !== 'drafted_by_me');
        expect.soft([ROW_FIELDS.filter((k) => !(k in x)), extra, typeof x['drafted_by_me']], `${who.name}, ${keyOf(m, x['offer_id'] as string)}: the six row fields, approver_name when set, and a boolean drafted_by_me; nothing else`).toEqual([[], [], 'boolean']);
      }
    }
    // Spelled out, so a wrong mapping cannot hide behind the helper.
    const rec = flags(m, list(C.recA, {}, m.t, opts(2)));
    expect.soft(rec, 'the Recruiter who drafted three: true on those three, false on the other three').toEqual({
      recWaiting: true, recDraft: true, recApproved: true, rec2Waiting: false, rec2Sent: false, bothWaiting: false,
    });
    expect.soft(flags(m, list(C.bothA, {}, m.t, opts(3))), 'the person with both ticks: true on their own waiting offer only').toEqual({
      recWaiting: false, recDraft: false, recApproved: false, rec2Waiting: false, rec2Sent: false, bothWaiting: true,
    });
    expect.soft(Object.values(flags(m, list(C.apprA, {}, m.t, opts(4)))), 'the approver-only person drafted nothing: false on every row').toEqual(A_SUBMITTED.map(() => false));
    const ap = rowsOf(list(C.recA, {}, m.t, opts(5))).find((x) => x['offer_id'] === m.id['recApproved']) ?? {};
    expect.soft(ap['approver_name'], 'an approved row still names its approver').toBeTruthy();

    // The filters keep the flag: state=WAITING_APPROVAL is what the screen reads.
    for (const [who, want] of [
      [C.apprA, { bothWaiting: false, rec2Waiting: false, recWaiting: false }],
      [C.bothA, { bothWaiting: true, rec2Waiting: false, recWaiting: false }],
      [C.recA, { bothWaiting: false, rec2Waiting: false, recWaiting: true }],
    ] as const) {
      const r = list(who, { state: 'WAITING_APPROVAL' }, m.t, opts(6));
      expect.soft(idsOf(r), `${who.name}: state=WAITING_APPROVAL, newest first`).toEqual(newest(m, ['recWaiting', 'rec2Waiting', 'bothWaiting']));
      expect.soft(flags(m, r), `${who.name}: state=WAITING_APPROVAL keeps drafted_by_me`).toEqual(want);
    }
    expect.soft(flags(m, list(C.recA, { candidate_id: K.a[3]! }, m.t, opts(7))), 'candidate_id keeps drafted_by_me').toEqual({ rec2Waiting: false });
    expect.soft(flags(m, list(C.rec2A, { candidate_id: K.a[3]! }, m.t, opts(8))), 'and for the person who drafted it').toEqual({ rec2Waiting: true });

    // Paging: two a page, every row once, in order, each with its flag.
    for (const who of [C.rec2A, C.apprA]) {
      const seen: Array<[string, unknown]> = [];
      let token: string | undefined;
      let pages = 0;
      do {
        const pg = list(who, { limit: '2', ...(token ? { nextToken: token } : {}) }, m.t, opts(10 + pages));
        expect.soft(statusOf(pg), `${who.name} page ${pages + 1} (${describe(pg)})`).toBe(200);
        expect.soft(rowsOf(pg).length <= 2, `${who.name} page ${pages + 1} holds at most 2`).toBe(true);
        seen.push(...rowsOf(pg).map((x) => [x['offer_id'] as string, x['drafted_by_me']] as [string, unknown]));
        token = bodyOf(pg)?.nextToken ?? undefined;
        pages++;
      } while (token && pages < 10);
      const keys = who === C.apprA ? A_SUBMITTED : A_KEYS;
      expect.soft(seen, `${who.name}: the pages together hold every row once, newest first, each with its own drafted_by_me`).toEqual(newest(m, keys).map((o) => [o, m.drafter[keyOf(m, o)] === who.sub]));
    }

    // One Query on the company-keyed index, never a Scan, nothing else read but the module read.
    const r = list(C.apprA, { state: 'WAITING_APPROVAL' }, m.t, opts(30));
    const db = dbOf(r);
    expect.soft(db.filter((c: any) => c.op === 'Scan').length, 'no Scan').toBe(0);
    const q = db.filter((c: any) => c.op === 'Query' && c.table === TABLE.state);
    expect.soft(q.length >= 1 && q.every((c: any) => c.input?.IndexName && JSON.stringify(c.input?.ExpressionAttributeValues ?? {}).includes(`TENANT#${A}#OFFER`)), `a Query on an index keyed TENANT#${A}#OFFER (got ${JSON.stringify(q.map((c: any) => [c.input?.IndexName, c.input?.ExpressionAttributeValues]))})`).toBe(true);
    expect.soft(db.filter((c: any) => !(c.op === 'Query' && c.table === TABLE.state) && !isModulesRead(c)).map((c: any) => `${c.op} ${c.table}`), 'and no other read but the module read').toEqual([]);
    expect.soft(r.calls.filter((c: any) => c.service === 'dynamodb' && /Put|Update|Delete|Write/.test(c.op)).length, 'the list writes nothing').toBe(0);

    // Wrong callers: 403 with no table read, also for the waiting read; Recruitment off: 403.
    for (const who of [C.hmA, C.adminA, C.empA, C.guestA, C.hrNoTickA]) {
      const x = list(who, { state: 'WAITING_APPROVAL' }, m.t, opts(31));
      expect.soft([...answer(x), dbOf(x).length], `${who.name}: 403 with no table read`).toEqual([403, FORBIDDEN, 0]);
    }
    const off = list(C.apprA, { state: 'WAITING_APPROVAL' }, withRecruitmentOff(m.t), opts(32));
    expect.soft([statusOf(off), dbOf(off).filter((c: any) => c.op === 'Query').length], 'Recruitment off: 403 and no offer read').toEqual([403, 0]);
  });

  test('AC-2 Company B: B\'s approver and Recruiter see only B\'s offers, each with drafted_by_me for B\'s caller; no row of A, also with headers and query naming A; A\'s callers never see a B row', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(300_000);
    const m = made();
    for (const [who, want] of [[C.apprB, { bApproved: false, bWaiting: false }], [C.recB, { bApproved: true, bWaiting: true }]] as const) {
      for (const [what, o] of [['plain', {}], ['headers naming A', { headers: FORGED_HEADERS_A }], ['query naming A', { query: FORGED_QUERY_A }]] as const) {
        const r = list(who, {}, m.t, opts(40, o as Opts));
        expect.soft(statusOf(r), `${who.name} (${what}) reads the list (${describe(r)})`).toBe(200);
        expect.soft(idsOf(r), `${who.name} (${what}): only B's offers, newest first`).toEqual(newest(m, B_KEYS));
        expect.soft(flags(m, r), `${who.name} (${what}): drafted_by_me worked out for B's caller`).toEqual(want);
      }
      const w = list(who, { state: 'WAITING_APPROVAL' }, m.t, opts(41, { headers: FORGED_HEADERS_A, query: FORGED_QUERY_A }));
      expect.soft(flags(m, w), `${who.name}: the waiting read holds B's waiting offer only, also with A named in headers and query`).toEqual({ bWaiting: want.bWaiting });
      expect.soft(answer(list(who, { candidate_id: K.a[0]! }, m.t, opts(42))), `${who.name} with A's candidate id: an empty list`).toEqual([200, { offers: [] }]);
    }
    for (const who of [C.recA, C.apprA, C.bothA]) {
      for (const o of [{}, { headers: FORGED_HEADERS, query: FORGED_QUERY }] as Opts[]) {
        for (const q of [{}, { state: 'WAITING_APPROVAL' }]) {
          const r = list(who, q, m.t, opts(43, o));
          expect.soft(idsOf(r).filter((x) => B_KEYS.map((k) => m.id[k]).includes(x)), `${who.name} ${JSON.stringify(q)}${o.headers ? ' with B named' : ''}: no B row`).toEqual([]);
          expect.soft(JSON.stringify(bodyOf(r)), `${who.name}: no B candidate id`).not.toMatch(/REC05B/);
        }
      }
    }
  });

  test('AC-3 Nothing about other people: no row carries drafted_by, a person id or an email; drafted_by_me is a boolean on every row', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(300_000);
    const m = made();
    for (const who of [C.recA, C.rec2A, C.bothA, C.apprA, C.recB, C.apprB]) {
      for (const q of [{}, { state: 'WAITING_APPROVAL' }, { limit: '2' }]) {
        const r = list(who, q, m.t, opts(50));
        expect(statusOf(r), `${who.name} ${JSON.stringify(q)} (${describe(r)})`).toBe(200);
        const raw = JSON.stringify(bodyOf(r));
        expect.soft(keysDeep(bodyOf(r)).filter((k) => ['drafted_by', 'drafted_by_name', 'approver_id', 'submitted_by', 'person_id', 'personId', 'sub', 'email', 'tenant_id', 'salary', 'history', 'approval_history'].includes(k)), `${who.name} ${JSON.stringify(q)}: no drafted_by, person id, email, company, salary or history key`).toEqual([]);
        expect.soft(PERSON_IDS.filter((p) => raw.includes(p)), `${who.name} ${JSON.stringify(q)}: no person id anywhere`).toEqual([]);
        expect.soft(raw, `${who.name} ${JSON.stringify(q)}: no email`).not.toMatch(/@/);
        expect.soft(raw, `${who.name} ${JSON.stringify(q)}: no company id`).not.toMatch(/ten_[a-z]{26}/);
        expect.soft(rowsOf(r).map((x) => typeof x['drafted_by_me']).filter((t) => t !== 'boolean'), `${who.name} ${JSON.stringify(q)}: drafted_by_me is true or false on every row`).toEqual([]);
        expect.soft(rowsOf(r).length > 0, `${who.name} ${JSON.stringify(q)}: there are rows to judge`).toBe(true);
      }
    }
  });
});
