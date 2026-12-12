import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { policyLines } from './support/rec-02/iam';
import { REPO } from './support/rec-05/lambda-harness';
import {
  C, CAND_NAME, R, S3_EMPTY, act, at, bodyOf, create, describe, get, ok, poolUsers, withRecruitmentOff, world, type Caller,
} from './support/rec-05/world';
import {
  A, B, BAD, D, K, NOW, TABLE, ago, av, companiesIn, companyLast, companyScans, dynamoCalls, eventLines, gsi2, gsi2KeyOf, gsi2Queries, job, keyValues,
  offer, offerEvents, offerLogLines, offerOf, ownerOf, rows, sagaOf, stateScans, valuesOf, withBadCompany, withSaga, withState, type Run, type Tables,
} from './support/rec-05.5/world';
import { offersWithoutRec08 } from './support/rec-08/grants'; // child lock rec-08.1
import { offersAsDevelop } from './support/nh-356/offers-as-develop'; // child lock rec-05.5.1
import { offersWithoutNh367 } from './support/nh-367/offers-lines'; // child lock rec-05.5.2

/**
 * REC-05.5 · Offer expiry reads each company's offers, not the whole table (Jira NH-328, amber). Lock acceptance-lock/rec-05.5, with
 * the child lock acceptance-lock/rec-09.7 (support/rec-09/policy-lines.json gains the one Scan line; support/rec-09/world.ts
 * offerRowOf gives its rows GSI2PK and GSI2SK). Spec: /mnt/project-files/onboarding-cards/specs/NH-328.md (rules 1 to 9, AC-1 to AC-9),
 * checked in NH-328-spec-check.md and NH-328-spec-check-round-2.md. Notes and the test writer's choices: cards/rec-05.5.md.
 *
 * The Lambda lines run the real lambda/monitorTalentFlowSLAs in a fresh Node process each call against REC-05's fake AWS and world
 * (support/rec-05), which they read and do not change. support/rec-05.5 adds offer rows in createOffer's shape, a company row whose id
 * is not a company id, and a run that can set the page sizes and refuse one company's GSI2 read or the company list (hook.mjs). AC-3
 * makes its offers through the real routes, as REC-05 AC-6 does. Terraform, seed-dev.py and offers.mjs are read as text. Nothing here
 * has a screen width: each test runs once, at 1280. Nothing calls AWS or any AI. No pepla-dev line (the final check reads the job's log).
 *
 * Pinned by the test writer where the spec is silent (each in cards/rec-05.5.md):
 *  - D-T-5.5.1 OFFER_ROW_SKIPPED and OFFER_READ_FAILED are written as one JSON object per log line (JSON.stringify), as the job's other
 *    event lines are, with exactly the fields rule 4 and rule 6 name.
 *  - D-T-5.5.2 "Recruitment on" is modulesOf's answer, so a company id that fails TENANT_ID_PATTERN is never named in any call or line.
 *  - D-T-5.5.3 The finish line's `companies` counts the listed companies with Recruitment on, `offers` the rows used (after rule 4).
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

// ---------------------------------------------------------------- the mixed world (offer rows written straight in)

/** Offers of the mixed world, at NOW (30 Nov 2026, "today" for expiry is 2026-11-30). */
const O = {
  aPast: 'offer-rec055-a-sent-past', aWait: 'offer-rec055-a-waiting', aSoon: 'offer-rec055-a-sent-soon', aDone: 'offer-rec055-a-approved',
  bPast: 'offer-rec055-b-sent-past', bWait: 'offer-rec055-b-waiting', dPast: 'offer-rec055-d-sent-past',
  plantedB: 'offer-rec055-b-planted-under-a', plantedA: 'offer-rec055-a-planted-under-b', plantedA2: 'offer-rec055-a-planted-under-b-2',
};
const S_WAIT_A = ago(3, 2);
const S_DONE_A = ago(6);
const S_WAIT_B = ago(5);
const D_CAND = 'CAND-REC05DOF000000000000000001';
/**
 * A: a SENT offer past its date, one waiting for approval, a SENT one within the warning days, and an APPROVED one whose candidate still
 * carries its wait. B: a SENT offer past its date and one waiting. D (Recruitment off): a SENT offer past its date.
 */
function mixed(): Tables {
  let t = world();
  t = withState(t, [
    ...offer({ id: O.aPast, candidate: K.a[0]!, state: 'SENT', expiry: '2026-11-28', submittedAt: ago(9) }),
    ...offer({ id: O.aWait, candidate: K.a[1]!, state: 'WAITING_APPROVAL', submittedAt: S_WAIT_A }),
    ...offer({ id: O.aSoon, candidate: K.a[2]!, state: 'SENT', expiry: '2026-12-01', submittedAt: ago(8) }),
    ...offer({ id: O.aDone, candidate: K.a[3]!, state: 'APPROVED', submittedAt: S_DONE_A }),
    ...offer({ id: O.bPast, candidate: K.b[0]!, state: 'SENT', expiry: '2026-11-27', submittedAt: ago(9) }),
    ...offer({ id: O.bWait, candidate: K.b[1]!, state: 'WAITING_APPROVAL', submittedAt: S_WAIT_B }),
    ...offer({ id: O.dPast, candidate: D_CAND, company: D, state: 'SENT', expiry: '2026-11-27', submittedAt: ago(9) }),
  ]);
  // The APPROVED offer's candidate still shows the wait it had (NH-315 clears it).
  return withSaga(t, K.a[3]!, { offerStatus: 'WAITING_APPROVAL', currentApprovalStep: 'APPROVER', approvalStartedAt: S_DONE_A, approvalAgeDays: 5 });
}
/** The mixed world plus company B's SENT offer, past its date, planted under company A's index key (and its live lock in B). */
const withPlantedB = (t: Tables) => withState(t, offer({ id: O.plantedB, candidate: K.b[2]!, state: 'SENT', expiry: '2026-11-26', submittedAt: ago(9), indexCompany: A }));
/** The same the other way round: company A's SENT offers, past their date, under company B's key (two, so the line counts). */
const withPlantedA = (t: Tables) => withState(t, [
  ...offer({ id: O.plantedA, candidate: K.a[4]!, state: 'SENT', expiry: '2026-11-26', submittedAt: ago(9), indexCompany: B }),
  ...offer({ id: O.plantedA2, candidate: K.a[6]!, state: 'SENT', expiry: '2026-11-26', submittedAt: ago(9), indexCompany: B }),
]);
/**
 * A's own row under A's key that is not an offer row: a history row (SK HISTORY#...) of A's SENT offer within the warning days, carrying
 * that offer's id, SENT, a past date and the offer's version. Used as an offer row, it would expire that offer.
 */
const withHistoryRow = (t: Tables) => withState(t, [av({
  PK: `OFFER#${O.aSoon}`, SK: 'HISTORY#0003', offer_id: O.aSoon, candidate_id: K.a[2]!, tenant_id: A, state: 'SENT', version: 3, expiry_date: '2026-11-26',
  GSI2PK: gsi2(A), GSI2SK: `${ago(1)}#${O.aSoon}#history`,
})]);

const OFFER_FIELDS = ['offerStatus', 'currentApprovalStep', 'approvalStartedAt', 'approvalAgeDays', 'expiryDate'];
const offerFieldsOf = (t: Tables, candidate: string) => Object.fromEntries(OFFER_FIELDS.filter((f) => f in sagaOf(t, candidate)).map((f) => [f, sagaOf(t, candidate)[f]]));
/** What the NH-315 copy writes on the mixed world at NOW (recorded on develop 655721e, the same run, before this card). */
const COPIED = {
  [K.a[0]!]: { offerStatus: 'SENT', expiryDate: '2026-11-28' },
  [K.a[1]!]: { offerStatus: 'WAITING_APPROVAL', currentApprovalStep: 'APPROVER', approvalStartedAt: S_WAIT_A, approvalAgeDays: 3 },
  [K.a[2]!]: { offerStatus: 'SENT', expiryDate: '2026-12-01' },
  [K.a[3]!]: { offerStatus: 'APPROVED', currentApprovalStep: null, approvalStartedAt: S_DONE_A, approvalAgeDays: 5 },
  [K.b[0]!]: { offerStatus: 'SENT', expiryDate: '2026-11-27' },
  [K.b[1]!]: { offerStatus: 'WAITING_APPROVAL', currentApprovalStep: 'APPROVER', approvalStartedAt: S_WAIT_B, approvalAgeDays: 5 },
};
const offerRowsText = (t: Tables) => JSON.stringify(rows(t).filter((r) => String(r['PK']).startsWith('OFFER#') || String(r['PK']).includes('#OFFER_LIVE#')));

/** The run went through to the end: no handler error and one finish line. */
function finished(what: string, r: Run) {
  expect.soft(r.error, `${what}: the job does not throw (${r.error?.name}: ${r.error?.message?.slice(0, 200)})`).toBeUndefined();
  expect.soft(eventLines(r, 'SLA_MONITOR_COMPLETE').length, `${what}: the run ends with one SLA_MONITOR_COMPLETE line`).toBe(1);
}

/**
 * Rule 4 and AC-5 (b): every call the run made on the state table, and every OfferAnswered event, names one company at most, and that
 * company owns the row the call is for (read from the world before the run). A transaction's items all name the same company.
 */
function ownCompanyOnly(what: string, before: Tables, r: Run) {
  const wrong: string[] = [];
  const judge = (label: string, input: any) => {
    const owners = [...new Set(keyValues(input).map((v) => ownerOf(before, v)).filter((x): x is string => Boolean(x)))];
    const named = companiesIn({ k: input.Key ?? input.Item?.PK ?? null, c: input.ConditionExpression ? input.ExpressionAttributeValues : null, q: input.KeyConditionExpression ? input.ExpressionAttributeValues : null, i: input.Item?.tenant_id ?? null });
    if (owners.length > 1) wrong.push(`${label}: keys of ${owners.join(' and ')}`);
    const extra = named.filter((x) => !owners.includes(x));
    if (extra.length) wrong.push(`${label} (row of ${owners.join(',') || 'no company'}): names ${extra.join(', ')}`);
    return owners;
  };
  for (const c of dynamoCalls(r)) {
    if (c.op === 'TransactWriteItems') {
      const all = new Set<string>();
      (c.input?.TransactItems ?? []).forEach((ti: any, n: number) => {
        const [kind, i] = Object.entries(ti)[0] as [string, any];
        if (i.TableName === TABLE.state) judge(`transaction item ${n} ${kind} ${JSON.stringify(i.Key ?? {}).slice(0, 120)}`, i).forEach((o) => all.add(o));
      });
      if (all.size > 1) wrong.push(`one transaction writes rows of ${[...all].join(' and ')}`);
      continue;
    }
    if (c.table !== TABLE.state) continue;
    judge(`${c.op} ${JSON.stringify(c.input?.Key ?? c.input?.IndexName ?? '').slice(0, 120)}`, c.input);
  }
  for (const e of offerEvents(r)) {
    const owner = ownerOf(before, `OFFER#${e?.offer_id}`);
    if (e?.tenant_id !== owner) wrong.push(`OfferAnswered for ${e?.offer_id} names ${e?.tenant_id}, the offer is ${owner}'s`);
  }
  expect.soft(wrong, `${what}: every call for a row names that row's own company only`).toEqual([]);
}

// ---------------------------------------------------------------- AC-3: offers made through the routes (REC-05 AC-6's world)

const AFTER_EXPIRY = '2026-12-11T08:00:00.000Z';
const draftBody = (candidate: string, extra: Record<string, unknown> = {}) => ({ candidate_id: candidate, salary: 487250.75, start_date: '2027-01-04', expiry_date: '2026-12-10', benefits: 'Medical aid.', ...extra });
const PDF = { file_name: 'Signed offer.pdf', content_type: 'application/pdf', file_size: 245_760 };
type Goal = 'DRAFT' | 'WAITING_APPROVAL' | 'APPROVED' | 'SENT' | 'ACCEPTED' | 'DECLINED' | 'WITHDRAWN';
/** One candidate's offer taken to `upTo` through the real routes, as REC-05 AC-6 builds its world (rec-05.spec.ts `build`). */
function build(t0: Tables, candidate: string, upTo: Goal, n0: number, body: Record<string, unknown> = {}) {
  const drafter: Caller = candidate.includes('REC05B') ? C.recB : C.recA;
  const approver: Caller = candidate.includes('REC05B') ? C.apprB : C.apprA;
  const s3 = structuredClone(S3_EMPTY);
  let t = t0;
  let r: Run;
  const step = (what: string, run: Run) => { expect(ok(run), `${what} (${candidate}): ${describe(run)}`).toBe(true); r = run; t = run.tables; return run; };
  step('draft', create(drafter, draftBody(candidate, body), t, { now: at(n0) }));
  const id = bodyOf(r!).offer_id as string;
  if (upTo === 'WITHDRAWN') { step('withdraw', act(R.withdraw, drafter, id, { note: 'The role was put on hold.' }, t, { now: at(n0 + 1) })); return { t, id, candidate }; }
  if (upTo === 'DRAFT') return { t, id, candidate };
  step('submit', act(R.submit, drafter, id, {}, t, { now: at(n0 + 1) }));
  if (upTo === 'WAITING_APPROVAL') return { t, id, candidate };
  step('approve', act(R.approve, approver, id, { version: bodyOf(r!).version }, t, { now: at(n0 + 2) }));
  if (upTo === 'APPROVED') return { t, id, candidate };
  step('send', act(R.send, drafter, id, {}, t, { now: at(n0 + 3) }));
  if (upTo === 'SENT') return { t, id, candidate };
  if (upTo === 'ACCEPTED') {
    const up = step('signed upload', act(R.upload, drafter, id, PDF, t, { now: at(n0 + 4) }));
    s3.objects[bodyOf(up).signed_key] = { size: PDF.file_size, contentType: PDF.content_type };
    step('accept', act(R.answer, drafter, id, { answer: 'ACCEPTED', signed_key: bodyOf(up).signed_key, confirmed_start_date: '2027-01-04' }, t, { now: at(n0 + 5), extra: { s3, cognito: { users: poolUsers() } } }));
  } else step('decline', act(R.answer, drafter, id, { answer: 'DECLINED' }, t, { now: at(n0 + 4) }));
  return { t, id, candidate };
}

test.describe('REC-05.5 Offer expiry reads each company\'s offers, not the whole table', () => {
  // ---------------------------------------------------------------- AC-1

  test('AC-1 Companies come from the list: one paged Scan series of PROFILE rows, every page read; a GSI2 Query for A and for B, none for D (Recruitment off) or an id that is not a company id', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(120_000);
    // A page of one row: B's company row read last, after a company row whose id fails the pattern.
    const t = companyLast(withBadCompany(mixed()), B);
    const r = job(t, NOW, { page: 1 });
    finished('page of one', r);
    const tenantRows = (t[TABLE.tenants] ?? []).map((x) => ({ pk: x['pk'], sk: x['sk'] }));
    const scans = companyScans(r);
    expect.soft(scans.length, `the companies table is read in one paged series: one Scan per page, with a page of one row that is ${tenantRows.length} (got ${scans.length})`).toBe(tenantRows.length);
    expect.soft(scans.map((c: any) => c.input?.ExclusiveStartKey ?? null), 'the first Scan starts at the top and each next one where the last stopped, in order (no second series)')
      .toEqual(tenantRows.map((_x, i) => (i === 0 ? null : tenantRows[i - 1])));
    for (const c of scans.slice(0, 1)) {
      expect.soft(c.input?.FilterExpression ?? '', 'filtered to company rows').toMatch(/begins_with/);
      expect.soft(valuesOf(c).sort(), 'by TENANT# and PROFILE').toEqual(['PROFILE', 'TENANT#']);
    }
    const keys = gsi2Queries(r).map(gsi2KeyOf);
    expect.soft([...new Set(keys)].sort(), 'a GSI2 Query for A and for B (B is on the last page), and none for D or the bad id').toEqual([gsi2(A), gsi2(B)].sort());
    expect.soft(offerOf(r.tables, O.bPast)?.['state'], 'B\'s SENT offer past its date (B read from the last page) is EXPIRED').toBe('EXPIRED');
    expect.soft(offerOf(r.tables, O.dPast)?.['state'], 'D\'s offer (Recruitment off) stays SENT').toBe('SENT');
    // (The company list's own page keys name every row of the table, the bad one too: those are the only calls that may.)
    expect.soft(r.calls.filter((c: any) => c.service !== 'log' && !scans.includes(c) && JSON.stringify(c.input ?? c).includes(BAD)).map((c: any) => `${c.service} ${c.op}`), 'no other call names the bad id').toEqual([]);
    expect.soft(r.calls.filter((c: any) => c.service === 'log' && String(c.message).includes(BAD)).map((c: any) => c.message), 'no log line names the bad id').toEqual([]);
    expect.soft(offerLogLines(r).filter((l) => l.includes('Module off, skipped') && l.includes(D)).length, 'D is skipped with the line "Module off, skipped" and its id').toBeGreaterThan(0);
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 Offers are read per company, never by Scan: no state-table Scan names OFFER; each company\'s GSI2PK in one paged series per run; with a page of one row every offer is handled', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(120_000);
    const before = mixed();
    const r = job(before, NOW, { qpage: 1 });
    finished('query page of one', r);
    const offerScans = stateScans(r).filter((c: any) => valuesOf(c).some((v) => v === 'OFFER' || v.startsWith('OFFER#')));
    expect.soft(offerScans.map((c: any) => c.input?.FilterExpression), 'no Scan of the state table carries OFFER or OFFER# in its filter values').toEqual([]);
    for (const [company, n] of [[A, 4], [B, 2]] as const) {
      const mine = gsi2Queries(r).filter((c: any) => gsi2KeyOf(c) === gsi2(company));
      expect.soft(mine.filter((c: any) => !c.input?.ExclusiveStartKey).length, `${company === A ? 'A' : 'B'}: one paged series (one Query from the top), not one for expiry and another for the copy`).toBe(1);
      expect.soft(mine.length, `${company === A ? 'A' : 'B'}: every page read, one Query per offer with a page of one (${n})`).toBe(n);
    }
    // All of A's four offers are handled.
    expect.soft(offerOf(r.tables, O.aPast)?.['state'], 'A\'s SENT offer past its date: EXPIRED').toBe('EXPIRED');
    for (const cand of [K.a[1]!, K.a[2]!, K.a[3]!]) expect.soft(offerFieldsOf(r.tables, cand), `${cand}: copied as the NH-315 work does`).toEqual(COPIED[cand]);
    expect.soft(offerOf(r.tables, O.bPast)?.['state'], 'B\'s SENT offer past its date: EXPIRED').toBe('EXPIRED');
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 Expiry unchanged: REC-05 AC-6\'s world (offers made through the routes) expires A\'s and B\'s SENT offers past the date once each, with their own company; nothing else changes; A off keeps A\'s', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(400_000);
    let t = world();
    const sentA = build(t, K.a[22]!, 'SENT', 0); t = sentA.t;
    const later = build(t, K.a[23]!, 'SENT', 10, { expiry_date: '2026-12-20', start_date: '2027-01-10' }); t = later.t;
    const approved = build(t, K.a[24]!, 'APPROVED', 20); t = approved.t;
    const draft = build(t, K.a[25]!, 'DRAFT', 30); t = draft.t;
    const sentB = build(t, K.b[2]!, 'SENT', 40); t = sentB.t;
    const accepted = build(t, K.a[13]!, 'ACCEPTED', 50); t = accepted.t;
    const declined = build(t, K.a[14]!, 'DECLINED', 60); t = declined.t;
    const withdrawn = build(t, K.a[15]!, 'WITHDRAWN', 70); t = withdrawn.t;
    const waiting = build(t, K.a[16]!, 'WAITING_APPROVAL', 80); t = waiting.t;
    const before = t;
    const m = job(before, AFTER_EXPIRY);
    finished('expiry run', m);
    expect.soft([sentA.id, sentB.id].map((x) => offerOf(m.tables, x)?.['state']), 'both companies\' SENT offers past the date: EXPIRED').toEqual(['EXPIRED', 'EXPIRED']);
    for (const [what, x] of [['SENT not yet past', later.id], ['APPROVED', approved.id], ['DRAFT', draft.id], ['ACCEPTED', accepted.id], ['DECLINED', declined.id], ['WITHDRAWN', withdrawn.id], ['WAITING_APPROVAL', waiting.id]] as const) {
      expect.soft(JSON.stringify(offerOf(m.tables, x)), `an offer ${what}: the row is byte for byte as before`).toBe(JSON.stringify(offerOf(before, x)));
    }
    const ev = offerEvents(m).sort((a: any, b: any) => String(a.offer_id).localeCompare(String(b.offer_id)));
    expect.soft(ev, 'one OfferAnswered EXPIRED for each, carrying its own company').toEqual([
      { tenant_id: A, offer_id: sentA.id, candidate_id: sentA.candidate, answer: 'EXPIRED' }, { tenant_id: B, offer_id: sentB.id, candidate_id: sentB.candidate, answer: 'EXPIRED' },
    ].sort((a, b) => a.offer_id.localeCompare(b.offer_id)));
    const g = bodyOf(get(C.recA, sentA.id, m.tables, { now: AFTER_EXPIRY }));
    const h = ((g?.history ?? []) as any[]).at(-1) ?? {};
    expect.soft([g?.state, h.from, h.to, h.by_kind, h.by_name ?? null], 'the history says the system expired it').toEqual(['EXPIRED', 'SENT', 'EXPIRED', 'system', null]);
    expect.soft(sagaOf(m.tables, sentA.candidate)['currentStage'], 'the candidate stays in Offer').toBe('OFFER');
    const m2 = job(m.tables, new Date(Date.parse(AFTER_EXPIRY) + 3_600_000).toISOString());
    finished('second run', m2);
    expect.soft(offerEvents(m2).length, 'the next run sends no second event').toBe(0);
    expect.soft(offerRowsText(m2.tables), 'and changes no offer and no live lock again').toBe(offerRowsText(m.tables));
    const off = job(withRecruitmentOff(before, A), AFTER_EXPIRY);
    finished('A off', off);
    expect.soft(offerOf(off.tables, sentA.id)?.['state'], 'company A with Recruitment off: its SENT offer stays SENT').toBe('SENT');
    expect.soft(offerOf(off.tables, sentB.id)?.['state'], 'while company B\'s expires').toBe('EXPIRED');
    expect.soft(offerEvents(off).map((e: any) => e?.tenant_id), 'and only B gets an event').toEqual([B]);
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 The NH-315 copy unchanged: waiting offers, an offer that stopped waiting, and SENT offers within the warning days give the same candidate fields as on develop 655721e', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(120_000);
    const before = mixed();
    const r = job(before, NOW);
    finished('copy run', r);
    for (const cand of Object.keys(COPIED)) expect.soft(offerFieldsOf(r.tables, cand), `${cand} (${CAND_NAME[cand]?.join(' ')}): the offer fields on the candidate`).toEqual(COPIED[cand]);
    expect.soft(offerFieldsOf(r.tables, K.a[5]!), 'a candidate with no offer: no offer fields').toEqual({});
    // Rule 8: the copy onto candidates comes before expiry in the run, as today.
    const calls = dynamoCalls(r);
    const lastCopy = calls.map((c: any, i: number) => (c.op === 'UpdateItem' && JSON.stringify(c.input ?? {}).includes('offerStatus') ? i : -1)).reduce((x: number, y: number) => Math.max(x, y), -1);
    const firstExpiry = calls.findIndex((c: any) => c.op === 'TransactWriteItems');
    expect.soft(lastCopy >= 0 && firstExpiry > lastCopy, `rule 8: every copy onto a candidate (last at call ${lastCopy}) comes before the first expiry write (call ${firstExpiry})`).toBe(true);
    // A second run an hour later writes nothing more on these candidates (the age stays, nothing new to copy).
    const r2 = job(r.tables, new Date(Date.parse(NOW) + 3_600_000).toISOString());
    finished('second copy run', r2);
    for (const cand of Object.keys(COPIED)) expect.soft(offerFieldsOf(r2.tables, cand), `${cand}: unchanged an hour later`).toEqual(COPIED[cand]);
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 Company walk: a B row under A\'s key (and an A row under B\'s) is refused and named once by count; every read names one company and every write for a row names that row\'s company only; exactly A\'s and B\'s keys are queried', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(180_000);
    // (a) B's SENT offer, past its date, planted under A's GSI2PK.
    const before = withPlantedB(mixed());
    const r = job(before, NOW);
    finished('B row under A', r);
    expect.soft(JSON.stringify(offerOf(r.tables, O.plantedB)), '(a) the planted B row is not expired or changed').toBe(JSON.stringify(offerOf(before, O.plantedB)));
    expect.soft(offerFieldsOf(r.tables, K.b[2]!), '(a) nothing is copied onto its candidate').toEqual(offerFieldsOf(before, K.b[2]!));
    expect.soft(offerEvents(r).filter((e: any) => e?.offer_id === O.plantedB), '(a) no event for it').toEqual([]);
    expect.soft(eventLines(r, 'OFFER_ROW_SKIPPED'), '(a) one OFFER_ROW_SKIPPED line, naming A only, with the count').toEqual([{ event: 'OFFER_ROW_SKIPPED', tenantId: A, count: 1 }]);
    expect.soft([O.bPast, O.aPast].map((x) => offerOf(r.tables, x)?.['state']), '(a) B\'s and A\'s own offers past their date still expire').toEqual(['EXPIRED', 'EXPIRED']);
    // (b) per read and per row.
    for (const c of gsi2Queries(r)) {
      expect.soft(companiesIn(c.input?.ExpressionAttributeValues), `(b) the GSI2 Query for ${gsi2KeyOf(c)} names exactly one company in its key value`).toHaveLength(1);
      expect.soft(gsi2KeyOf(c), '(b) its key value is that company\'s offer key').toBe(gsi2(companiesIn(c.input?.ExpressionAttributeValues)[0]!));
    }
    ownCompanyOnly('(b) B row under A', before, r);
    // (c) exactly A's and B's keys, each in one series (no key taken from a row and read again).
    expect.soft(gsi2Queries(r).filter((c: any) => !c.input?.ExclusiveStartKey).map(gsi2KeyOf).sort(), '(c) the GSI2PK values queried are exactly A\'s and B\'s, once each').toEqual([gsi2(A), gsi2(B)].sort());

    // The other way round: two A SENT offers, past their date, under B's key; and under A's own key a row of A that is not an offer row.
    const before2 = withHistoryRow(withPlantedA(mixed()));
    const r2 = job(before2, NOW);
    finished('A rows under B', r2);
    for (const [id, cand] of [[O.plantedA, K.a[4]!], [O.plantedA2, K.a[6]!]] as const) {
      expect.soft(JSON.stringify(offerOf(r2.tables, id)), `(a) the planted A row ${id} is not expired or changed`).toBe(JSON.stringify(offerOf(before2, id)));
      expect.soft(offerFieldsOf(r2.tables, cand), '(a) nothing is copied onto its candidate').toEqual(offerFieldsOf(before2, cand));
    }
    expect.soft(offerOf(r2.tables, O.aSoon)?.['state'], 'rule 4: a row under A\'s key that is not an offer row (SK HISTORY#) is not used: the offer it names stays SENT').toBe('SENT');
    expect.soft(eventLines(r2, 'OFFER_ROW_SKIPPED').sort((x: any, y: any) => String(x.tenantId).localeCompare(String(y.tenantId))), 'one OFFER_ROW_SKIPPED line per company per run, with its count: A 1 (the history row), B 2')
      .toEqual([{ event: 'OFFER_ROW_SKIPPED', tenantId: A, count: 1 }, { event: 'OFFER_ROW_SKIPPED', tenantId: B, count: 2 }]);
    ownCompanyOnly('(b) A row under B', before2, r2);
    expect.soft(gsi2Queries(r2).filter((c: any) => !c.input?.ExclusiveStartKey).map(gsi2KeyOf).sort(), '(c) exactly A\'s and B\'s keys, once each').toEqual([gsi2(A), gsi2(B)].sort());

    // (b) on the plain mixed world too, at a time when both companies' offers are expired and copied in the same run.
    const plainBefore = mixed();
    const r3 = job(plainBefore, NOW);
    finished('mixed world', r3);
    expect.soft(offerEvents(r3).map((e: any) => `${e?.tenant_id} ${e?.offer_id}`).sort(), 'both companies\' offers past the date expire in this run').toEqual([`${A} ${O.aPast}`, `${B} ${O.bPast}`].sort());
    ownCompanyOnly('(b) mixed world', plainBefore, r3);
    expect.soft(eventLines(r3, 'OFFER_ROW_SKIPPED'), 'no row is skipped when every row is its company\'s own').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 One company\'s failure: A\'s GSI2 read refused gives one OFFER_READ_FAILED with A and the error name, B still expires, the run ends; the company list refused touches no offer and the SLA work still runs', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(180_000);
    const before = mixed();
    const r = job(before, NOW, { fail: { gsi2: gsi2(A) } });
    finished('A\'s read refused', r);
    expect.soft(gsi2Queries(r).some((c: any) => gsi2KeyOf(c) === gsi2(A)), 'A\'s offers were asked for (and refused)').toBe(true);
    expect.soft(eventLines(r, 'OFFER_READ_FAILED'), 'one OFFER_READ_FAILED line with A\'s id and the error name').toEqual([{ event: 'OFFER_READ_FAILED', tenantId: A, error: 'ProvisionedThroughputExceededException' }]);
    expect.soft(offerOf(r.tables, O.bPast)?.['state'], 'B\'s SENT offer past its date still expires').toBe('EXPIRED');
    expect.soft(offerFieldsOf(r.tables, K.b[1]!), 'and B\'s waiting offer is still copied').toEqual(COPIED[K.b[1]!]);
    expect.soft(offerOf(r.tables, O.aPast)?.['state'], 'A\'s SENT offer stays SENT this run').toBe('SENT');
    for (const cand of [K.a[0]!, K.a[1]!, K.a[2]!, K.a[3]!]) expect.soft(offerFieldsOf(r.tables, cand), `${cand}: A's candidate is not touched this run`).toEqual(offerFieldsOf(before, cand));
    expect.soft(offerEvents(r).map((e: any) => e?.tenant_id), 'only B\'s event').toEqual([B]);
    // B's read refused the other way round: A still expires.
    const rb = job(before, NOW, { fail: { gsi2: gsi2(B) } });
    finished('B\'s read refused', rb);
    expect.soft(eventLines(rb, 'OFFER_READ_FAILED'), 'one OFFER_READ_FAILED line with B\'s id').toEqual([{ event: 'OFFER_READ_FAILED', tenantId: B, error: 'ProvisionedThroughputExceededException' }]);
    expect.soft([O.aPast, O.bPast].map((x) => offerOf(rb.tables, x)?.['state']), 'A\'s offer expires, B\'s stays SENT').toEqual(['EXPIRED', 'SENT']);

    // The company list refused. The world also holds one missed interview of company A (rule 2 of REC-09 marks its candidate), so the
    // interview work is judged by its write, the same as in a normal run (not by how it finds the interview).
    const IV = 'iv-rec055-missed-a';
    const ivWorld = withState(before, [av({
      PK: `CANDIDATE#${K.a[7]!}`, SK: `INTERVIEW#${IV}`, interviewId: IV, candidateId: K.a[7]!, tenant_id: A, interviewType: 'HR_SCREEN', status: 'SCHEDULED',
      scheduledAt: ago(2), votesRequired: 2, panelMemberIds: [], createdAt: ago(5),
    })]);
    const missed = (t: Tables) => { const x = sagaOf(t, K.a[7]!); return { interviewMissedAt: x['interviewMissedAt'], interviewMissedId: x['interviewMissedId'], interviewMissedSlot: x['interviewMissedSlot'] }; };
    const normal = job(ivWorld, NOW);
    finished('normal run with the missed interview', normal);
    expect.soft(missed(normal.tables), 'a normal run marks A\'s missed interview on its candidate').toEqual({ interviewMissedAt: NOW, interviewMissedId: IV, interviewMissedSlot: ago(2) });
    const c = job(ivWorld, NOW, { fail: { companies: true } });
    finished('company list refused', c);
    expect.soft(missed(c.tables), 'rule 6: with the company list refused the interview work still runs: the same mark is written').toEqual(missed(normal.tables));
    expect.soft(companyScans(c).length, 'the company list was asked for (and refused)').toBeGreaterThan(0);
    expect.soft(eventLines(c, 'OFFER_READ_FAILED'), 'one OFFER_READ_FAILED line with no company').toEqual([{ event: 'OFFER_READ_FAILED', error: 'ProvisionedThroughputExceededException' }]);
    expect.soft(offerRowsText(c.tables), 'no offer and no live lock is touched').toBe(offerRowsText(ivWorld));
    for (const cand of Object.keys(COPIED)) expect.soft(offerFieldsOf(c.tables, cand), `${cand}: nothing copied or cleared`).toEqual(offerFieldsOf(before, cand));
    expect.soft(offerEvents(c), 'no OfferAnswered').toEqual([]);
    expect.soft(gsi2Queries(c).length, 'no offer is read').toBe(0);
    expect.soft(sagaOf(c.tables, K.applied)['slaBreachedAt'], 'the SLA breach of the base world is still written').toBe(NOW);
    expect.soft(eventLines(c, 'sla_breached').length, 'with its line').toBeGreaterThan(0);
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 Offer log lines carry no person: no offer id, candidate id, email, name or amount in any offer line of any run (normal, rows skipped, a company refused, the list refused, writes refused)', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(240_000);
    const t = withHistoryRow(withPlantedA(withPlantedB(mixed())));
    const writes = (ops: string[]) => ({ extra: { cognito: { users: poolUsers() }, fail: { service: 'dynamodb', ops, message: `planted failure ${CAND_NAME[K.a[0]!]!.join(' ')} 465000` } } });
    const runs: [string, Run][] = [
      ['normal', job(t, NOW)],
      ['A refused', job(t, NOW, { fail: { gsi2: gsi2(A) } })],
      ['list refused', job(t, NOW, { fail: { companies: true } })],
      ['expiry writes refused', job(t, NOW, writes(['TransactWriteItems']))],
      ['updates refused', job(t, NOW, writes(['UpdateItem']))],
    ];
    const names = Object.values(CAND_NAME).flat().filter((n) => n.length > 3);
    const person = new RegExp(`offer-|OFFER#|CAND-|@|\\d{5,}|${names.map((n) => n.replace(/[^A-Za-z-]/g, '')).join('|')}|Made Up|planted failure`);
    for (const [what, r] of runs) {
      const lines = offerLogLines(r);
      expect.soft(lines.some((l) => l.includes('SLA_MONITOR_COMPLETE')), `${what}: the finish line is there to judge`).toBe(true);
      expect.soft(lines.filter((l) => person.test(l)), `${what}: no offer line names an offer, a candidate, an email, a name or an amount`).toEqual([]);
    }
    expect.soft(offerLogLines(runs[3]![1]).some((l) => l.includes('OFFER_EXPIRY_FAILED')), 'the refused expiry write gives its line (judged above)').toBe(true);
    expect.soft(offerLogLines(runs[4]![1]).some((l) => l.includes('recruitment_offer_mirror_error')), 'the refused copy gives its line (judged above)').toBe(true);
    expect.soft(offerLogLines(runs[0]![1]).some((l) => l.includes('Module off, skipped')), 'D\'s module line is there (judged above)').toBe(true);
  });

  // ---------------------------------------------------------------- AC-8

  test('AC-8 Terraform: monitor_slas_rec09 gains exactly one statement line, Scan on the companies table (not an index, no condition); the base monitor_slas policy is as on develop; no moved or removed block for the job', async ({}, testInfo) => {
    once(testInfo.project.name);
    const all = policyLines() as Record<string, { role: string; pairs?: string[]; squash?: string }>;
    const NEW = 'Allow dynamodb:Scan arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_tenants_table} null';
    // REC-09.6 (NH-316): the hourly job's PutItem on the state table is gone from monitor_slas_rec09, so it is gone from this list too.
    const REC09_ON_DEVELOP = [
      'Allow cognito-idp:AdminGetUser arn:aws:cognito-idp:af-south-1:000000000000:userpool/${local.tf_naleko_pool_id} null',
      'Allow cognito-idp:ListUsersInGroup arn:aws:cognito-idp:af-south-1:000000000000:userpool/${local.tf_naleko_pool_id} null',
      'Allow dynamodb:GetItem arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_roles} null',
      'Allow dynamodb:PutItem arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_notifications} null',
      'Allow dynamodb:Query arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_roles} null',
      'Allow dynamodb:Query arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_tenants_table} null',
      'Allow kms:Decrypt aws_kms_key.talent_flow_agent_audit.arn null',
      'Allow kms:Decrypt aws_kms_key.talent_flow_state.arn null',
      'Allow kms:DescribeKey aws_kms_key.talent_flow_state.arn null',
      'Allow kms:GenerateDataKey aws_kms_key.talent_flow_agent_audit.arn null',
      'Allow sqs:SendMessage aws_sqs_queue.talent_flow_notification.arn null',
    ];
    const BASE_ON_DEVELOP = [
      'Allow dynamodb:GetItem arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_config} null',
      'Allow dynamodb:GetItem arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_config}/index/* null',
      'Allow dynamodb:GetItem arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_tenants_table} null',
      'Allow dynamodb:Query arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_config} null',
      'Allow dynamodb:Query arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_config}/index/* null',
      'Allow dynamodb:Query arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_state} null',
      'Allow dynamodb:Query arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_state}/index/* null',
      'Allow dynamodb:Scan arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_state} null',
      'Allow dynamodb:Scan arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_state}/index/* null',
      'Allow dynamodb:UpdateItem arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_state} null',
      'Allow events:PutEvents aws_cloudwatch_event_bus.talent_flow.arn null',
      'Allow local.tf_kms_actions aws_kms_key.talent_flow_state.arn null',
      'Allow logs:CreateLogGroup arn:aws:logs:af-south-1:000000000000:log-group:/aws/lambda/${local.tf_lambda_monitor_slas}:* null',
      'Allow logs:CreateLogStream arn:aws:logs:af-south-1:000000000000:log-group:/aws/lambda/${local.tf_lambda_monitor_slas}:* null',
      'Allow logs:PutLogEvents arn:aws:logs:af-south-1:000000000000:log-group:/aws/lambda/${local.tf_lambda_monitor_slas}:* null',
      'Allow xray:PutTelemetryRecords * null',
      'Allow xray:PutTraceSegments * null',
    ];
    const rec09 = all['talent-flow-infra/monitor_slas_rec09'];
    expect.soft(rec09?.role, 'monitor_slas_rec09 is on the monitor_slas role').toBe('monitor_slas');
    expect.soft(rec09?.squash, 'monitor_slas_rec09 is readable line by line').toBeUndefined();
    expect.soft([...(rec09?.pairs ?? [])].sort(), 'monitor_slas_rec09: its develop lines plus exactly the one Scan on the companies table').toEqual([...REC09_ON_DEVELOP, NEW].sort());
    const base = all['talent-flow-infra/monitor_slas'];
    expect.soft([...(base?.pairs ?? [])].sort(), 'the base monitor_slas policy is as on develop 655721e').toEqual([...BASE_ON_DEVELOP].sort());
    const scanLines = Object.entries(all).filter(([, p]) => p.role === 'monitor_slas').flatMap(([k, p]) => (p.pairs ?? []).filter((l) => /dynamodb:Scan .*tenants/.test(l)).map((l) => `${k}: ${l}`));
    expect.soft(scanLines, 'the job\'s role holds Scan on the companies table once, in monitor_slas_rec09 (not on an index, no condition)').toEqual([`talent-flow-infra/monitor_slas_rec09: ${NEW}`]);
    const blocks: string[] = [];
    for (const dir of ['infra', 'talent-flow-infra']) {
      for (const f of readdirSync(join(REPO, dir)).filter((n) => n.endsWith('.tf'))) {
        const text = readFileSync(join(REPO, dir, f), 'utf8');
        for (const m of text.matchAll(/^(moved|removed)\s*\{[\s\S]*?^\}/gm)) if (/monitor_slas/.test(m[0])) blocks.push(`${dir}/${f}: ${m[0].split('\n').slice(0, 3).join(' ')}`);
      }
    }
    expect.soft(blocks, 'no moved or removed block names the job\'s role, policies or function').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-9

  test('AC-9 Shared file untouched, seed row fixed: offers.mjs is byte for byte as on develop 655721e; the seed\'s draftOffer row carries GSI2PK TENANT#{tenant_id}#OFFER and a GSI2SK', async ({}, testInfo) => {
    once(testInfo.project.name);
    // Child lock rec-08.1 (REC-08 rule 6): the salary reveal's one recordView line (it now passes the candidate) is read back as its develop text.
    // Child lock rec-05.5.1 (NH-356): createOffer is read back as its develop d7ce49d text; every other line is judged as before.
    // Child lock rec-05.5.2 (NH-367): NH-367's exact lines (T-367.1, support/nh-367/offers-lines.ts) are taken out first; nothing else is.
    const offers = offersWithoutRec08(offersAsDevelop(offersWithoutNh367(readFileSync(join(REPO, 'lambda', 'shared', 'recruitment-actions', 'offers.mjs'), 'utf8'))));
    expect.soft(createHash('sha256').update(offers).digest('hex'), '(a) lambda/shared/recruitment-actions/offers.mjs is byte for byte as on develop 655721e')
      .toBe('8bfcbefe442dfeb7795dc9e2e087e75976838be685400dd48b43c180d4e25395');
    const src = readFileSync(join(REPO, 'scripts', 'ci', 'seed-dev.py'), 'utf8');
    const start = src.indexOf('def seed_rec09(');
    expect(start, 'seed-dev.py has seed_rec09').toBeGreaterThan(-1);
    const end = src.indexOf('\ndef ', start + 10);
    const fn = src.slice(start, end === -1 ? undefined : end);
    const at = fn.indexOf('if name == "draftOffer":');
    expect(at, 'seed_rec09 has the draftOffer block').toBeGreaterThan(-1);
    const block = fn.slice(at).split(/\n {8}(?=\S)/)[0]!;
    const put = /ddb\.put_item\(TableName=STATE_TABLE, Item=\{[\s\S]*?\n\s*\}\)/.exec(block)?.[0] ?? '';
    expect.soft(put, '(b) the draftOffer block writes its offer row with put_item').toMatch(/"PK": \{"S": f"OFFER#\{offer_id\}"\}/);
    expect.soft(put, '(b) with GSI2PK TENANT#{tenant_id}#OFFER, as the other seeded offers').toMatch(/"GSI2PK": \{"S": f"TENANT#\{tenant_id\}#OFFER"\}/);
    expect.soft(put, '(b) and a GSI2SK').toMatch(/"GSI2SK": \{"S": /);
  });
});
