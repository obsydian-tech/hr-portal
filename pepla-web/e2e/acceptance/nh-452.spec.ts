import { ON_DEV, expect, test } from './support/fixtures';
import { authorizer, type Who } from './support/nh-373/world';
import {
  A, B, DIGITS, ME, SUB, bankReq, before, hashOf, indexQueries, pid, profile, proofObjects, request, reqId, run, secureWith, someone,
  type Out, type Person, type Row,
} from './support/nh-374/world';

/**
 * NH-452 (ER-10 follow-up, red): when HR (or the owner) opens their OWN bank change request, the answer carries no bank checks, so the names
 * of colleagues who hold the same account never reach them (spec onboarding-cards/specs/NH-452.md, D-452.1 to D-452.7). One test per
 * criterion. Every test runs the real lambda/personRequestsRead (and, in AC-6, lambda/personRequestDecide) once per call in a fresh Node
 * process against NH-374's fake AWS (support/nh-374/fake-aws, used as it is), and counts every read the handler sends, by key. They run once,
 * at 1280, with no browser; there is no dev test (D-452.4). All people, companies and numbers are invented test data. Nothing reaches AWS
 * or any AI. Card notes (the choices these tests make where the spec is silent): cards/nh-452.md (T-452.x).
 * Expected on today's develop (5ec0c87): AC-1, AC-2, AC-3, AC-4 and AC-7 fail (the checks are worked out on an own request); AC-5 and AC-6
 * pass (they guard what must not change).
 */
const once = (t: import('@playwright/test').TestInfo) => test.skip(t.project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at one width, before merge: it runs a handler.');
const shown = (r: Out) => `${r.status} ${r.raw.slice(0, 300)} ${r.error ? JSON.stringify(r.error).slice(0, 600) : ''}`;
const req = (r: Out) => (r.body as any)?.request;
const checksOf = (r: Out) => req(r)?.checks;
const names = (c: any) => (c?.same_account?.people ?? []).map((p: any) => p.name).sort();
const ids = (c: any) => (c?.same_account?.people ?? []).map((p: any) => p.person_id).sort();
const logLines = (r: Out) => r.logs.map((l) => { try { return JSON.parse(l); } catch { return { message: l }; } });
const logged = (r: Out, message: string) => logLines(r).filter((l) => l?.message === message).length;

/** HR A (Naledi Sithole, company A, sub SUB.hr) has a record of their own: HRP. */
const HRP: Person = { id: pid(5, 'hra') };
const HRP_B: Person = { id: pid(6, 'hrb'), tenant: B };
const H = hashOf(A, DIGITS);
const H_B = hashOf(B, DIGITS);
const CREATED = '2026-12-10T16:01:00.000Z';
const DECIDED = '2026-12-11T09:00:00.000Z';
/** The colleagues whose records hold the same account (one of them leaving), and one who does not. */
const sipho = someone(10, { first: 'Sipho', last: 'Dube', hash: H });
const lerato = someone(11, { first: 'Lerato', last: 'Nkosi', status: 'ON_NOTICE', hash: H });
const zodwa = someone(13, { first: 'Zodwa', last: 'Different', hash: hashOf(A, '999888777') });
const COLLEAGUES = [...sipho.rows, ...lerato.rows, ...zodwa.rows];
/** Every word that would tell HR A who holds the account: the two names (first and last) and their person ids. */
const SECRET_WORDS = ['Sipho', 'Dube', 'Lerato', 'Nkosi', sipho.person.id, lerato.person.id];
const leaks = (r: Out) => SECRET_WORDS.filter((w) => r.raw.includes(w));

/** A record's PROFILE, linked by sub (or not, `sub: null`) with a work email, and its SECURE holding the old account. */
function record(p: Person, o: { sub?: string | null; mail?: string; first?: string; last?: string; n?: number } = {}): Row[] {
  return [
    profile({ ...p, sub: o.sub === undefined ? SUB.hr : o.sub, first: o.first ?? 'Naledi', last: o.last ?? 'Sithole', preferred: null, markers: { bank_account: reqId(o.n ?? 1) }, extra: { work_email: o.mail ?? 'naledi.private@mail.example' } }),
    secureWith(p, { hash: hashOf(p.tenant ?? A, '1100000009'), digits: '1100000009' }),
  ];
}
/** A waiting bank request n (asking for the shared account) and an earlier bank request within 30 days (so check 3 has something to find). */
const waitingRows = (p: Person, hash = H, n = 1): Row[] => [
  bankReq(p, n, { hash, at: CREATED }),
  bankReq(p, n + 1, { hash: hashOf(p.tenant ?? A, '1100000002'), status: 'DECLINED', at: before(CREATED, 5 * 24 * 3600 * 1000), decidedAt: before(CREATED, 4 * 24 * 3600 * 1000) }),
];
/** The checks kept with a decision (as personRequestDecide stores them: person ids only). */
const KEPT = {
  v: 1, checked_at: DECIDED, same_account: { result: 'found', people: [{ person_id: sipho.person.id }, { person_id: lerato.person.id }], more: 0 },
  status: { result: 'none', status: null }, recent: { result: 'none', requests: [] },
};
/** A bank request n decided by the owner (Bongani Zulu), with the checks kept. */
const decidedRow = (p: Person, status: 'APPROVED' | 'DECLINED', n = 1): Row => request(p, {
  n, type: 'bank_account', status, at: CREATED, decidedAt: DECIDED, decidedBy: SUB.owner, decidedByName: 'Bongani Zulu',
  ...(status === 'DECLINED' ? { reason: 'The letter is not from the bank.' } : { effective: '2026-12-11' }), extra: { new_bank_hash: H, guard_results: KEPT },
});
/** A caller of NH-373's stand-in with some claims changed (undefined removes one). */
function authorizerFor(who: Who, change: Record<string, unknown> = {}): unknown {
  const a = structuredClone(authorizer(who)) as { jwt: { claims: Record<string, unknown> } };
  for (const [k, v] of Object.entries(change)) { if (v === undefined) delete a.jwt.claims[k]; else a.jwt.claims[k] = v; }
  return a;
}
/** One read of request n of person p (GET /v1/people/{id}/requests/{request_id}). */
const readOf = (rows: Row[], who: Who, p: Person = HRP, n = 1, claims: Record<string, unknown> = {}) =>
  run({ route: 'hrOne', authorizer: authorizerFor(who, claims), path: { id: p.id, request_id: reqId(n) } }, { rows });
const pkOf = (p: Person) => `TENANT#${p.tenant ?? A}#PERSON#${p.id}`;

/**
 * Every DynamoDB read the handler sent, by key (T-452.2, the spec check's note on AC-4): "GetItem <pk> <sk>", "Query <pk> <first sk words>",
 * "Query index <name>", and how many times each.
 */
function readsByKey(r: Out): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of r.reads) {
    const i = c.input ?? {};
    let k: string;
    if (c.op === 'GetItem') k = `GetItem ${i.Key?.pk?.S} ${i.Key?.sk?.S}`;
    else if (c.op === 'Query' && i.IndexName) k = `Query index ${i.IndexName}`;
    else if (c.op === 'Query') k = `Query ${i.ExpressionAttributeValues?.[':pk']?.S} ${i.ExpressionAttributeValues?.[':p']?.S ?? ''} ${i.FilterExpression ? 'filtered' : 'all'}`;
    else k = `${c.op} ${JSON.stringify(i.Key ?? i.IndexName ?? '')}`;
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}
/** What reading one of p's requests reads today, and nothing else: p's PROFILE, p's SECURE, and findRequest's one Query of p's REQ items. */
const ONLY_THE_REQUEST = (p: Person) => ({ [`GetItem ${pkOf(p)} PROFILE`]: 1, [`GetItem ${pkOf(p)} SECURE`]: 1, [`Query ${pkOf(p)} REQ# filtered`]: 1 });

test.describe('NH-452 no bank checks on your own bank request (runs the handler once, at 1280)', () => {
  // ------------------------------------------------------------------------------------------------ AC-1
  test('AC-1 Own waiting bank request, matched by sign-in id: 200, own true, checks null, no colleague\'s name or person id anywhere in the answer', async ({}, testInfo) => {
    once(testInfo);
    const rows = [...record(HRP), ...waitingRows(HRP), ...COLLEAGUES];
    // The stand-in is right: the owner reading the same request is shown both colleagues (D-374.11), so a null below is the fix, not an empty world.
    const owner = readOf(rows, 'adminA');
    expect(owner.status, `the owner reads HR A's request (${shown(owner)})`).toBe(200);
    expect.soft([checksOf(owner)?.same_account?.result, names(checksOf(owner)), checksOf(owner)?.recent?.result], 'the stand-in: two colleagues hold the account and an earlier bank change is found').toEqual(['found', ['Lerato Nkosi', 'Sipho Dube'], 'found']);

    const mine = readOf(rows, 'hrA');
    expect(mine.status, `HR A reads their own waiting bank request (${shown(mine)})`).toBe(200);
    expect.soft(req(mine)?.own, 'the answer says it is their own').toBe(true);
    expect.soft(req(mine)?.status, 'and that it is waiting').toBe('waiting');
    expect.soft(Object.prototype.hasOwnProperty.call(req(mine) ?? {}, 'checks'), 'the checks field is still there').toBe(true);
    expect.soft(checksOf(mine), 'checks: null (D-452.1)').toBeNull();
    expect.soft(leaks(mine), 'no colleague\'s name or person id anywhere in the answer').toEqual([]);
  });

  // ------------------------------------------------------------------------------------------------ AC-2
  test('AC-2 Own request matched by verified email (another case): checks null; with the email not verified (false or "false") it is not own and the checks are sent as today', async ({}, testInfo) => {
    once(testInfo);
    const rows = [...record(HRP, { sub: null, mail: 'Naledi.SITHOLE@SunbirdBakery.example' }), ...waitingRows(HRP), ...COLLEAGUES];
    const mine = readOf(rows, 'hrA');
    expect(mine.status, `HR A reads their own request, linked by email only (${shown(mine)})`).toBe(200);
    expect.soft(req(mine)?.own, 'own: true (verified email, any case)').toBe(true);
    expect.soft(checksOf(mine), 'checks: null').toBeNull();
    expect.soft(leaks(mine), 'no colleague\'s name or person id in the answer').toEqual([]);
    for (const v of [false, 'false'] as const) {
      const r = readOf(rows, 'hrA', HRP, 1, { email_verified: v });
      expect(r.status, `email_verified ${JSON.stringify(v)} (${shown(r)})`).toBe(200);
      expect.soft(req(r)?.own, `email_verified ${JSON.stringify(v)}: not own`).toBe(false);
      expect.soft([checksOf(r)?.same_account?.result, names(checksOf(r))], `email_verified ${JSON.stringify(v)}: the checks are sent, with the names, as today`).toEqual(['found', ['Lerato Nkosi', 'Sipho Dube']]);
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-3
  test('AC-3 Own decided bank request with kept checks (approved, and declined, by the owner): checks null, no colleague\'s name or id; decided_by_name still the owner\'s', async ({}, testInfo) => {
    once(testInfo);
    for (const status of ['APPROVED', 'DECLINED'] as const) {
      const rows = [...record(HRP), decidedRow(HRP, status), ...COLLEAGUES];
      const owner = readOf(rows, 'adminA');
      expect.soft([owner.status, names(checksOf(owner)), checksOf(owner)?.kept_at], `${status}: the stand-in, the owner still sees the kept checks with names (${shown(owner)})`).toEqual([200, ['Lerato Nkosi', 'Sipho Dube'], DECIDED]);
      const mine = readOf(rows, 'hrA');
      expect(mine.status, `${status}: HR A reads their own decided request (${shown(mine)})`).toBe(200);
      expect.soft([req(mine)?.own, req(mine)?.status], `${status}: own, and its status`).toEqual([true, status === 'APPROVED' ? 'approved' : 'declined']);
      expect.soft(checksOf(mine), `${status}: checks null`).toBeNull();
      expect.soft(leaks(mine), `${status}: no colleague's name or person id in the answer`).toEqual([]);
      expect.soft([req(mine)?.decided_by_name, req(mine)?.decided_at], `${status}: who decided and when, as today`).toEqual(['Bongani Zulu', DECIDED]);
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-4
  test('AC-4 Nothing is read for the checks on an own request: by key, only the reader\'s own PROFILE, SECURE and the one REQ Query; no bank_account index Query; no BANK_GUARD line; REQUEST_READ once', async ({}, testInfo) => {
    once(testInfo);
    const cases: [string, Row[], Record<string, unknown>][] = [
      ['AC-1 waiting, by sign-in id', [...record(HRP), ...waitingRows(HRP), ...COLLEAGUES], {}],
      ['AC-2 waiting, by verified email', [...record(HRP, { sub: null, mail: 'naledi.sithole@sunbirdbakery.example' }), ...waitingRows(HRP), ...COLLEAGUES], {}],
      ['AC-3 approved, kept checks', [...record(HRP), decidedRow(HRP, 'APPROVED'), ...COLLEAGUES], {}],
      ['AC-3 declined, kept checks', [...record(HRP), decidedRow(HRP, 'DECLINED'), ...COLLEAGUES], {}],
    ];
    for (const [name, rows] of cases) {
      // The counting works: the owner reading the same request sends the checks' reads (the index, or the colleagues' PROFILEs).
      const owner = readOf(rows, 'adminA');
      const ownerKeys = readsByKey(owner);
      expect.soft(Object.keys(ownerKeys).some((k) => k === 'Query index bank_account' || k === `GetItem ${pkOf(sipho.person)} PROFILE`), `${name}: the stand-in counts the checks' reads when the owner reads it (${JSON.stringify(ownerKeys)})`).toBe(true);

      const mine = readOf(rows, 'hrA');
      expect(mine.status, `${name}: 200 (${shown(mine)})`).toBe(200);
      expect.soft(readsByKey(mine), `${name}: every read, by key, is one of the three today's read of a request makes`).toEqual(ONLY_THE_REQUEST(HRP));
      expect.soft(indexQueries(mine).length, `${name}: no Query of the bank_account index`).toBe(0);
      expect.soft(mine.reads.filter((c) => c.input?.Key?.sk?.S === 'PROFILE' && c.input?.Key?.pk?.S !== pkOf(HRP)).length, `${name}: no GetItem of anyone else's PROFILE`).toBe(0);
      expect.soft(logged(mine, 'BANK_GUARD'), `${name}: no BANK_GUARD line`).toBe(0);
      expect.soft(logged(mine, 'REQUEST_READ'), `${name}: REQUEST_READ logged once, as today`).toBe(1);
      expect.soft(mine.writes.length, `${name}: nothing written`).toBe(0);
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-5
  test('AC-5 Someone else\'s request is unchanged: HR A reading a colleague\'s waiting and decided bank requests gets the checks with names; the owner and another HR person reading HR A\'s own request still get them (D-374.11)', async ({}, testInfo) => {
    once(testInfo);
    // A colleague (Thandi, NH-374's ME) asks for the shared account; HR A reads it. The same world as AC-1, on the colleague.
    const thandi = [...record(ME, { sub: SUB.me, mail: 'thandi.mokoena@sunbirdbakery.example', first: 'Thandiwe', last: 'Mokoena' }), ...waitingRows(ME)];
    const open = readOf([...thandi, ...record(HRP), ...COLLEAGUES], 'hrA', ME);
    expect(open.status, `HR A reads a colleague's waiting bank request (${shown(open)})`).toBe(200);
    expect.soft(req(open)?.own, 'not own').toBe(false);
    expect.soft(checksOf(open), 'the checks, worked out now, exactly as NH-374 gives them').toEqual({
      same_account: { result: 'found', people: [{ person_id: sipho.person.id, name: 'Sipho Dube' }, { person_id: lerato.person.id, name: 'Lerato Nkosi' }].sort((a, b) => (a.person_id < b.person_id ? -1 : 1)), more: 0 },
      status: { result: 'none', status: null },
      recent: { result: 'found', requests: [{ request_id: reqId(2), at: before(CREATED, 5 * 24 * 3600 * 1000), status: 'declined' }] },
      year: { result: 'none', request_id: null, at: null }, // NH-558
      kept_at: null,
    });
    expect.soft(logged(open, 'BANK_GUARD'), 'one BANK_GUARD line, as today').toBe(1);
    expect.soft(indexQueries(open).length, 'the bank_account index is asked, as today').toBeGreaterThan(0);

    const decided = readOf([...record(ME, { sub: SUB.me, mail: 'thandi.mokoena@sunbirdbakery.example', first: 'Thandiwe', last: 'Mokoena' }), decidedRow(ME, 'APPROVED'), ...record(HRP), ...COLLEAGUES], 'hrA', ME);
    expect(decided.status, `HR A reads a colleague's decided bank request (${shown(decided)})`).toBe(200);
    expect.soft(checksOf(decided), 'the kept checks with the names read now, exactly as NH-374 gives them').toEqual({
      same_account: { result: 'found', people: [{ person_id: sipho.person.id, name: 'Sipho Dube' }, { person_id: lerato.person.id, name: 'Lerato Nkosi' }], more: 0 },
      status: { result: 'none', status: null }, recent: { result: 'none', requests: [] }, kept_at: DECIDED,
    });

    // HR A's own request, read by someone else: the owner and another HR person (Lerato Nkosi's login is hr2A, not a person on this record).
    for (const who of ['adminA', 'hr2A'] as const) {
      for (const [what, rows] of [['waiting', [...record(HRP), ...waitingRows(HRP), ...COLLEAGUES]], ['approved', [...record(HRP), decidedRow(HRP, 'APPROVED'), ...COLLEAGUES]]] as const) {
        const r = readOf([...rows], who);
        expect.soft([r.status, req(r)?.own, names(checksOf(r)), ids(checksOf(r))], `${who} reads HR A's ${what} request: not own, the checks with names and ids`).toEqual([200, false, ['Lerato Nkosi', 'Sipho Dube'], [sipho.person.id, lerato.person.id].sort()]);
      }
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-6
  test('AC-6 Other types and routes unchanged: HR A\'s own ID, tax, legal name and date of birth requests (checks null, own true); the list and the proof link on HR A\'s own request; deciding it is still 403 OWN_REQUEST with no bank_account Query', async ({}, testInfo) => {
    once(testInfo);
    const types = ['id_number', 'tax_number', 'legal_name', 'date_of_birth'] as const;
    for (const [i, type] of types.entries()) {
      const n = 20 + i;
      const r = readOf([...record(HRP, { n }), request(HRP, { n, type, at: CREATED }), ...COLLEAGUES], 'hrA', HRP, n);
      expect.soft([r.status, req(r)?.request_type, req(r)?.own, checksOf(r)], `${type}: 200, own, checks null (${shown(r)})`).toEqual([200, type, true, null]);
      expect.soft(readsByKey(r), `${type}: the same three reads as today`).toEqual(ONLY_THE_REQUEST(HRP));
    }
    const rows = [...record(HRP), ...waitingRows(HRP), ...COLLEAGUES];
    // The list: HR A's own waiting request is listed with the five keys, and nothing about checks.
    const list = run({ route: 'hrList', authorizer: authorizerFor('hrA') }, { rows });
    expect(list.status, `the list (${shown(list)})`).toBe(200);
    const listed = ((list.body as any)?.requests ?? []).filter((x: any) => x.person_id === HRP.id);
    expect.soft(listed, 'HR A\'s own waiting request, as the list gives it today').toEqual([{ person_id: HRP.id, request_id: reqId(1), request_type: 'bank_account', display_name: 'Thandi Mokoena', created_at: CREATED }]);
    expect.soft(list.raw, 'the list carries no checks').not.toMatch(/checks|same_account|guard_results/);
    expect.soft(indexQueries(list).length, 'and asks no bank_account index').toBe(0);
    // The proof link on HR A's own request: a 5-minute link, as today.
    const proof = run({ route: 'hrProof', authorizer: authorizerFor('hrA'), path: { id: HRP.id, request_id: reqId(1) }, body: {} }, { rows, objects: proofObjects(HRP, 1) });
    expect.soft([proof.status, (proof.body as any)?.expiresIn, typeof (proof.body as any)?.url], `the proof link on HR A's own request (${shown(proof)})`).toEqual([200, 300, 'string']);
    expect.soft(proof.raw, 'the proof link answer carries no checks').not.toMatch(/checks|same_account/);
    // Deciding their own: refused before any check is worked out.
    for (const body of [{ decision: 'approve', version: 4 }, { decision: 'decline', reason: 'Testing.' }]) {
      const d = run({ route: 'decide', authorizer: authorizerFor('hrA'), path: { id: HRP.id, request_id: reqId(1) }, body }, { rows });
      expect.soft([d.status, (d.body as any)?.error], `HR A ${body.decision}s their own request: 403 OWN_REQUEST (${shown(d)})`).toEqual([403, 'OWN_REQUEST']);
      expect.soft([indexQueries(d).length, d.writes.length, leaks(d)], `${body.decision}: no bank_account Query, nothing written, no names`).toEqual([0, 0, []]);
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-7
  test('AC-7 Company walk: company B\'s HR whose sub is on company A\'s PROFILE gets 404 at A\'s address, never checks; company B\'s HR\'s own bank request in company B gets checks null', async ({}, testInfo) => {
    once(testInfo);
    // The planted clash: company A's HR record carries company B's HR's sub.
    const rowsA = [...record(HRP, { sub: SUB.hrB }), ...waitingRows(HRP), ...COLLEAGUES];
    const walk = readOf(rowsA, 'hrB');
    expect.soft([walk.status, walk.body], `company B's HR at company A's address: 404, as today (${shown(walk)})`).toEqual([404, { error: 'Not found' }]);
    expect.soft(leaks(walk), 'no colleague\'s name or person id').toEqual([]);
    expect.soft(readsByKey(walk)[`GetItem ${pkOf(HRP)} PROFILE`] ?? 0, 'company A\'s PROFILE is never read: the key is company B\'s').toBe(0);
    expect.soft(indexQueries(walk).length, 'no bank_account Query').toBe(0);

    // Company B's HR has their own record and bank request in company B, and a company-B colleague holds the same account.
    const bColleague = someone(30, { tenant: B, first: 'Kagiso', last: 'Bee', hash: H_B });
    const rowsB = [...record(HRP_B, { sub: SUB.hrB, first: 'Bea', last: 'Hr' }), ...waitingRows(HRP_B, H_B), ...bColleague.rows, ...rowsA];
    const ownerB = readOf(rowsB, 'adminA', HRP_B, 1, { tenant_id: B, sub: 'sub-nh452-owner-b-0009', email: 'owner@company-b.example' });
    expect.soft([ownerB.status, names(checksOf(ownerB))], `the stand-in: company B's owner sees the company-B colleague on it, and no one from company A (${shown(ownerB)})`).toEqual([200, ['Kagiso Bee']]);
    const mine = readOf(rowsB, 'hrB', HRP_B);
    expect(mine.status, `company B's HR reads their own bank request (${shown(mine)})`).toBe(200);
    expect.soft([req(mine)?.own, checksOf(mine)], 'own, checks null').toEqual([true, null]);
    expect.soft([mine.raw.includes('Kagiso'), mine.raw.includes(bColleague.person.id), leaks(mine)], 'no colleague of either company in the answer').toEqual([false, false, []]);
    expect.soft([indexQueries(mine).length, logged(mine, 'BANK_GUARD')], 'nothing worked out').toEqual([0, 0]);
  });
});
