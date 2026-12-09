import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { ON_DEV } from './support/fixtures';
import { card, showStage } from './support/ang-01/gallery';
import { WHO, enter, expect, quiet, test, type HireFake } from './support/rec-ui/harness';
import type { CognitoFake } from './support/cognito-fake';
import type { ModulesFake } from './support/mod-02/modules-fake';
import type { SignInPage } from './support/fixtures';
import { phoneProblems } from './support/rec-ui-02/offer-tab';
import { C } from './support/rec-04/callers';
import { bodyOf, describe as say, statusOf } from './support/rec-04/world';
import { anyWrite, changedRows, logsOf } from './support/rec-04/roles';
import { answerSchema, checker, readDoc, type Doc } from './support/rec-14/schema';
import { list, many, runRoute, withRows } from './support/rec-15/world';
import { recordRun } from './support/rec-15c/world';
import { runSeed } from './support/rec-06.2/seed';
import { REPO as ASK_REPO, askOnboarding, ask, resultOf, toolResults, modelInput, world as askWorld, Q as AQ, QO as AQO, type ModelScript } from './support/ask-rec-02/harness';
import { liveLock } from './support/rec-09/world';
import { ROOT, STACKS, baseCommit, changedFiles, filesAt, filesNow, policies, resources } from './support/nh-298/terraform';
import {
  A, B, IV_CANDS, K_OFFER_IDS, LOCK_V1, MISSING_CANDS, N, O, OFFER_LABEL, OFFER_TEXT, OFFER_WANT, Q, R, SUB, TABLE, candidateOfRead, failNth, interviewQueries,
  isActiveSettingsQuery, isInterviewQuery, isOfferRead, isVersionRead, offerReads, plain, readsOf, rowsOf, withMissingVersions, withNewerSettings, world,
  type Read, type Run, type Tables,
} from './support/nh-298/world';

/**
 * NH-298 · Board card line: "2 of 3 interviews" and "Offer sent" (REC-UI-01 rule 5 leftover; red). Jira NH-298, split from NH-291 (REC-UI-01.6).
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-298.md (rules 1 to 13, AC-1 to AC-14 and AC-13a; spec check passed in two rounds, 9 Dec 2026,
 * onboarding-cards/nh-298/NH-298-spec-check-1.md and -2.md). Decisions D-298.1 to D-298.8, words W-298.1 to W-298.3. Notes and what the tests take
 * where the spec is silent: cards/nh-298.md (T-298.1 up).
 *
 * Lock acceptance-lock/nh-298, with child locks nh-298.1 (older permission checks), rec-15.3, rec-15b.6 and rec-ui-01.10, all one commit.
 *
 * Server tests (AC-1 to AC-8, AC-13a) run the real lambda/getCandidates (the list), lambda/getCandidate (the record) and lambda/createCandidate,
 * each call a fresh Node process against REC-14's fake AWS over this card's world (support/nh-298/world.ts), at REC-15's fixed clock; the two AI
 * chats run through ASK-REC-02's harness with a scripted model. They run once, at 1280: nothing there has a screen width. AC-8 reads Terraform as
 * text and judges this change's own diff. Screen tests (AC-9 to AC-12) use the shared fake list (support/rec-ui/harness.ts, child lock rec-ui-01.10)
 * at 1280 and 390 wide. AC-13 is the one dev test (desktop, once). Nothing calls AWS or any AI service.
 *
 * Planned green before the build: AC-11 (the board makes no new request; proved on develop with the harness change left out), the two seed tests of
 * AC-13 (the seed is in this lock). AC-8 skips on a change that does not touch candidate-list.mjs (it judges the change's own diff).
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
const phone = () => test.info().project.name === 'phone-390';

const ROUTE = 'GET /v1/candidates';
/** Today's row keys (REC-15 D-T-A3, rec-15.1's not_hired_pending) and NH-298's three. */
const ROW_KEYS = ['applied_at', 'due_at', 'hiring_manager_id', 'id', 'level', 'mine', 'name', 'not_hired_pending', 'role_id', 'role_title', 'sla_status', 'stage', 'stage_entered_at'];
const NEW_KEYS = ['interviews_done', 'interviews_required', 'offer_sent'];
const rowsIn = (r: Run): any[] => (bodyOf(r)?.candidates ?? []) as any[];
const byId = (r: Run, id: string) => rowsIn(r).find((x) => x?.id === id);
const nums = (x: any) => [x?.interviews_done, x?.interviews_required];

let docCache: Doc | undefined;
const doc = () => (docCache ??= readDoc());
/** Every answer passes api/openapi.yaml for its route and status. */
function fits(label: string, route: string, ...runs: Run[]) {
  for (const r of runs) {
    const s = statusOf(r);
    expect.soft(checker(doc()).check(answerSchema(doc(), route, s), bodyOf(r)).map((p) => `${route} ${s}: ${p}`), `${label}: the answer passes api/openapi.yaml`).toEqual([]);
  }
}
function ok(r: Run, label: string) {
  expect(r.error, `${label}: the handler did not throw (${r.error?.message})`).toBeUndefined();
  expect(statusOf(r), `${label}: 200 (${say(r)})`).toBe(200);
}
/** Every row has exactly today's keys, the three new ones, and source only when stored. */
function keysRight(label: string, r: Run) {
  for (const x of rowsIn(r)) {
    const want = [...ROW_KEYS, ...NEW_KEYS, ...('source' in x ? ['source'] : [])].sort();
    expect.soft(Object.keys(x).sort(), `${label} ${x.id}: exactly the CandidateRow keys`).toEqual(want);
    for (const k of NEW_KEYS) expect.soft(k in x, `${label} ${x.id}: ${k} is present`).toBe(true);
  }
}

/** The numbers each Interview row of company A answers on the plain world (Standard pack: MID needs PHONE_SCREEN and TECHNICAL). */
const WANT: Record<string, [number, number]> = {
  [Q.full]: [1, 2], [Q.ready]: [2, 2], [Q.twice]: [1, 2], [Q.foreign]: [1, 2], [Q.junior]: [0, 1], [Q.senior]: [2, 3], [Q.old]: [1, 2],
  [N.mixed]: [0, 2], [N.zero]: [0, 0], [N.locked]: [1, 2], [N.unlocked]: [1, 2], [N.other]: [1, 2], [N.paged]: [2, 2],
};
/** With INTERVIEW_TYPES v2 (MID needs all three) and STAGE_CONFIG v2 active. */
const WANT_NEWER: Record<string, [number, number]> = {
  [Q.full]: [1, 2], [N.locked]: [1, 2], [Q.ready]: [2, 3], [N.unlocked]: [1, 3], [N.other]: [1, 3], [N.mixed]: [1, 3], [N.zero]: [0, 0], [Q.senior]: [2, 3], [N.paged]: [2, 3],
};

// ================================================================ server

test.describe('NH-298 server: the list sends the board line (Lambda tests)', () => {
  test('AC-1 Interview numbers: each Interview row answers what the record answers for it (2 of 3, 1 of 2, 0 of 1, 0 of 0); only COMPLETED interviews of a required type count, once per type; another company\'s interview row never counts; every other stage is null', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const t = world();
    const r = list(C.recruiter, {}, t);
    ok(r, 'the list');
    keysRight('AC-1', r);
    for (const [id, want] of Object.entries(WANT)) expect.soft(nums(byId(r, id)), `${id}: ${want[0]} of ${want[1]}`).toEqual(want);
    // The record is the reference: the same caller and world give the same numbers.
    const atInterview = rowsIn(r).filter((x) => x.stage === 'INTERVIEW');
    expect(atInterview.length, 'the page has Interview rows').toBeGreaterThanOrEqual(Object.keys(WANT).length);
    for (const x of atInterview) {
      const rec = recordRun(C.recruiter, x.id, t);
      expect.soft(statusOf(rec), `${x.id}: the record answers 200 (${say(rec)})`).toBe(200);
      expect.soft(nums(x), `${x.id}: the list's numbers equal the record's`).toEqual(nums(bodyOf(rec)));
    }
    for (const x of rowsIn(r).filter((y) => y.stage !== 'INTERVIEW')) expect.soft(nums(x), `${x.id} (${x.stage}): no numbers`).toEqual([null, null]);
    fits('AC-1', ROUTE, r);
    // Every interview row is read, not only the first page: with Query pages of 4 the numbers are the same.
    const paged = list(C.recruiter, {}, t, { queryPageSize: 4 });
    ok(paged, 'the list, Query pages of 4');
    for (const [id, want] of Object.entries(WANT)) expect.soft(nums(byId(paged, id)), `pages of 4, ${id}: ${want[0]} of ${want[1]}`).toEqual(want);
  });

  test('AC-1 A row held to an older INTERVIEW_TYPES is counted by that version; a row held to an older version of another setting is counted by the active INTERVIEW_TYPES and that older row is still read once; the record agrees', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const t = withNewerSettings();
    const r = list(C.recruiter, { stage: 'INTERVIEW' }, t);
    ok(r, 'the list, newer settings');
    for (const [id, want] of Object.entries(WANT_NEWER)) {
      expect.soft(nums(byId(r, id)), `${id}: ${want[0]} of ${want[1]}`).toEqual(want);
      const rec = recordRun(C.recruiter, id, t);
      expect.soft(nums(bodyOf(rec)), `${id}: the record says the same`).toEqual(want);
    }
    const versions = readsOf(r).filter(isVersionRead).map((x) => x.sk);
    expect.soft(versions.filter((s) => s === 'CONFIG#STAGE_CONFIG#v1').length, 'the older STAGE_CONFIG row is read, once (one cache per request)').toBe(1);
    expect.soft(versions.filter((s) => s === 'CONFIG#INTERVIEW_TYPES#v1').length, 'the older INTERVIEW_TYPES row is read, once').toBe(1);
    expect.soft(readsOf(r).filter(isVersionRead).every((x) => x.pk === `TENANT#${A}`), 'every version read is under company A').toBe(true);
    fits('AC-1 newer', ROUTE, r);
  });

  test('AC-2 Offer sent: true only for a SENT live offer (or an old OFFER_SENT or SENT row); every other answer is false; every non-Offer row is null; nothing of the offer is in the answer', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    const r = list(C.recruiter, { stage: 'OFFER' }, t);
    ok(r, 'the Offer list');
    keysRight('AC-2', r);
    for (const [id, want] of Object.entries(OFFER_WANT)) expect.soft(byId(r, id)?.offer_sent, `${OFFER_LABEL[id]}: offer_sent ${want}`).toBe(want);
    for (const id of K_OFFER_IDS) expect.soft(byId(r, id)?.offer_sent, `${id} (at Offer, no offer at all): false`).toBe(false);
    for (const x of rowsIn(r)) expect.soft(typeof x.offer_sent, `${x.id}: a yes or no at Offer`).toBe('boolean');
    const all = list(C.recruiter, {}, t);
    ok(all, 'the whole list');
    for (const x of rowsIn(all).filter((y) => y.stage !== 'OFFER')) expect.soft(x.offer_sent, `${x.id} (${x.stage}): null`).toBeNull();
    for (const run of [r, all]) {
      const text = JSON.stringify(bodyOf(run));
      for (const v of [...Object.values(O), ...Object.values(OFFER_TEXT)]) expect.soft(text.includes(v), `"${v}" (the offer's id, money, dates, drafter or note) is not in the answer`).toBe(false);
      expect.soft(/"(offer_id|offer_state|state|salary|currency|start_date|expiry_date|drafted_by|drafted_by_name|live_offer_id)"\s*:/.test(text), 'no offer key in the answer').toBe(false);
    }
    fits('AC-2', ROUTE, r, all);
  });

  test('AC-3 A hiring manager gets no offer fact: offer_sent null on every row, Offer rows included, and no lock or offer row is read; their numbers are the Recruiter\'s', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    const rec = list(C.recruiter, {}, t);
    for (const q of [{}, { stage: 'OFFER' }, { stage: 'INTERVIEW' }] as Record<string, string>[]) {
      const r = list(C.hmC1, q, t);
      ok(r, `the hiring manager ${JSON.stringify(q)}`);
      keysRight('AC-3', r);
      expect(rowsIn(r).length, `${JSON.stringify(q)}: the hiring manager sees rows`).toBeGreaterThan(0);
      if (q['stage'] !== 'INTERVIEW') expect(rowsIn(r).some((x) => x.stage === 'OFFER'), `${JSON.stringify(q)}: Offer rows among them`).toBe(true);
      for (const x of rowsIn(r)) expect.soft(x.offer_sent, `${x.id} (${x.stage}): null for a hiring manager`).toBeNull();
      expect.soft(offerReads(r).map((x) => `${x.op} ${x.pk} ${x.sk}`), `${JSON.stringify(q)}: no lock, offer or old offer row is read`).toEqual([]);
      for (const x of rowsIn(r).filter((y) => y.stage === 'INTERVIEW')) expect.soft(nums(x), `${x.id}: the Recruiter's numbers`).toEqual(nums(byId(rec, x.id)));
      fits('AC-3', ROUTE, r);
    }
    const sent = list(C.hmC1, { stage: 'OFFER' }, t);
    expect.soft(byId(sent, N.sent), 'the SENT offer\'s candidate is the hiring manager\'s own row').toBeTruthy();
  });

  test('AC-4 Company B never sees A\'s rows, numbers or offer; A\'s interview row under B\'s candidate and B\'s lock naming A\'s offer change nothing in B\'s answer', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    const b = list(C.recruiterB, {}, t);
    ok(b, 'B\'s Recruiter');
    keysRight('AC-4', b);
    const aIds = rowsOf(t, TABLE.state).filter((x) => x['SK'] === 'SAGA' && x['tenant_id'] === A).map((x) => String(x['candidateId']));
    const text = JSON.stringify(bodyOf(b));
    for (const id of aIds) expect.soft(text.includes(id), `A's candidate ${id} is not in B's answer`).toBe(false);
    expect.soft(nums(byId(b, Q.bCand)), 'B\'s Interview candidate: 1 of 2 (A\'s completed TECHNICAL under its key does not count)').toEqual([1, 2]);
    expect.soft(byId(b, N.bLockA)?.offer_sent, 'B\'s lock naming A\'s SENT offer: false').toBe(false);
    expect.soft(byId(b, N.bSent)?.offer_sent, 'B\'s own SENT offer: true').toBe(true);
    for (const v of [O['Blocka']!, ...Object.values(OFFER_TEXT)]) expect.soft(text.includes(v), `"${v}" is not in B's answer`).toBe(false);
    for (const x of offerReads(b)) {
      if (/#OFFER_LIVE#/.test(String(x.pk))) expect.soft(String(x.pk).startsWith(`TENANT#${B}#`), `B's lock reads are under B's key (${x.pk})`).toBe(true);
    }
    expect.soft(readsOf(b).filter(isVersionRead).every((x) => x.pk === `TENANT#${B}`), 'B\'s settings reads are B\'s').toBe(true);
    const a = list(C.recruiter, {}, t);
    for (const id of [Q.bCand, N.bLockA, N.bSent]) expect.soft(JSON.stringify(bodyOf(a)).includes(id), `B's ${id} is not in A's answer`).toBe(false);
    fits('AC-4', ROUTE, b, a);
  });

  test('AC-5 Reads stay bounded: only rows on the page are read for, only Interview rows get an interview Query, only Offer rows get offer reads, settings are read once per request, a page with no Interview or Offer row reads as today, and nothing is written', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const t = withRows(world(), many(101, { prefix: 'NHP', role: R.fleet }));
    const r = list(C.recruiter, { role_id: R.fleet, limit: '100' }, t);
    ok(r, 'a page of 100 of a role with more rows');
    expect(rowsIn(r).length, 'a full page').toBe(100);
    expect(typeof bodyOf(r)?.nextToken, 'and more after it').toBe('string');
    const page = new Map(rowsIn(r).map((x) => [x.id as string, x.stage as string]));
    const fleet = rowsOf(t, TABLE.state).filter((x) => x['SK'] === 'SAGA' && x['tenant_id'] === A && x['role_id'] === R.fleet).map((x) => String(x['candidateId']));
    const off = fleet.filter((id) => !page.has(id));
    expect(off.length, 'rows of the role are off the page').toBeGreaterThan(0);
    const ivRead = new Set(interviewQueries(r).map(candidateOfRead));
    const pageIv = [...page].filter(([, s]) => s === 'INTERVIEW').map(([id]) => id);
    expect.soft([...ivRead].sort(), 'exactly the page\'s Interview rows get an interview Query').toEqual([...pageIv].sort());
    const offerFor = new Set(offerReads(r).map(candidateOfRead).filter(Boolean));
    const pageOffer = [...page].filter(([, s]) => s === 'OFFER').map(([id]) => id);
    expect.soft([...offerFor].filter((id) => page.get(id!) !== 'OFFER'), 'offer reads only for the page\'s Offer rows').toEqual([]);
    expect.soft(pageOffer.filter((id) => !offerFor.has(id)), 'every Offer row on the page has its live offer read').toEqual([]);
    expect.soft(readsOf(r).filter((x) => x.op === 'GetItem' && /^OFFER#/.test(String(x.pk))).length <= pageOffer.length, 'at most one offer row read per Offer row').toBe(true);
    const named = (x: Read) => candidateOfRead(x);
    expect.soft(readsOf(r).map(named).filter((id) => id && off.includes(id)), 'nothing is read for a row off the page').toEqual([]);
    const active = readsOf(r).filter(isActiveSettingsQuery).map((x) => JSON.parse(x.raw)?.ExpressionAttributeValues?.[':sk']?.S as string);
    const perType = active.reduce<Record<string, number>>((m, k) => ({ ...m, [k]: (m[k] ?? 0) + 1 }), {});
    for (const [k, c] of Object.entries(perType)) expect.soft(c, `${k} is read at most ${k === 'CONFIG#SLA_THRESHOLDS' ? 'twice (today\'s stage clock read and the settings read)' : 'once'} per request`).toBeLessThanOrEqual(k === 'CONFIG#SLA_THRESHOLDS' ? 2 : 1);
    const vs = readsOf(r).filter(isVersionRead).map((x) => `${x.pk} ${x.sk}`);
    expect.soft(vs.length, 'each older version at most once').toBe(new Set(vs).size);
    expect.soft(anyWrite(r).map((c: any) => `${c.service} ${c.op}`), 'the request writes nothing').toEqual([]);
    expect.soft(changedRows(t, r.tables).length, 'no row is different').toBe(0);
    // A page with no Interview or Offer row makes exactly today's reads: the rows, the stage clock's one settings read, the role titles.
    const w = world();
    for (const [who, q] of [[C.recruiter, { stage: 'APPLIED' }], [C.recruiter, { stage: 'HIRED' }], [C.recruiter, { stage: 'NOT_HIRED' }], [C.hmC1, { stage: 'SCREENING' }]] as const) {
      const x = list(who, q as Record<string, string>, w);
      ok(x, `${JSON.stringify(q)}`);
      expect.soft(rowsIn(x).length, `${JSON.stringify(q)}: rows on the page`).toBeGreaterThan(0);
      const extra = readsOf(x).filter((y) => isInterviewQuery(y) || isOfferRead(y) || isVersionRead(y) || (y.op === 'GetItem' && /talent-flow-(state|config)$/.test(y.table)));
      expect.soft(extra.map((y) => `${y.op} ${y.table} ${y.pk ?? y.keyPk ?? ''}`), `${JSON.stringify(q)}: no interview, offer or version read`).toEqual([]);
      expect.soft(readsOf(x).filter(isActiveSettingsQuery).length, `${JSON.stringify(q)}: today's one settings read (the stage clock)`).toBeLessThanOrEqual(1);
      expect.soft(anyWrite(x).length, `${JSON.stringify(q)}: nothing written`).toBe(0);
      for (const y of rowsIn(x)) expect.soft([...nums(y), y.offer_sent], `${y.id}: all three null`).toEqual([null, null, null]);
    }
  });

  test('AC-6 A failed interview Query, lock read, offer read, old offer read or settings version read is a 500 with no list; the handler does not throw; the error\'s message is neither answered nor logged', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const t = world();
    const tn = withNewerSettings();
    const clean = list(C.recruiter, {}, t);
    const cleanN = list(C.recruiter, { stage: 'INTERVIEW' }, tn);
    ok(clean, 'clean');
    ok(cleanN, 'clean, newer settings');
    const cases: Array<[string, ReturnType<typeof failNth>, Record<string, string>, Tables]> = [
      ['an interview Query', failNth(clean, 'Query', isInterviewQuery), {}, t],
      ['a lock read', failNth(clean, 'GetItem', (x) => /#OFFER_LIVE#/.test(String(x.pk))), {}, t],
      ['an offer row read', failNth(clean, 'GetItem', (x) => /^OFFER#/.test(String(x.pk))), {}, t],
      ['an old offer row read', failNth(clean, 'GetItem', (x) => /^CANDIDATE#/.test(String(x.pk)) && x.sk === 'OFFER'), {}, t],
      ['a settings version read', failNth(cleanN, 'GetItem', isVersionRead), { stage: 'INTERVIEW' }, tn],
    ];
    for (const [label, fail, q, w] of cases) {
      expect(fail, `${label}: the clean run makes that read`).toBeTruthy();
      const r = list(C.recruiter, q, w, { fail: fail! });
      expect.soft(r.error, `${label}: the handler does not throw`).toBeUndefined();
      expect.soft(statusOf(r), `${label} fails: 500 (${say(r)})`).toBe(500);
      const body = JSON.stringify(bodyOf(r) ?? null);
      expect.soft(body, `${label}: no list, no counts, no numbers`).not.toMatch(/"candidates"|"counts"|interviews_|offer_sent/);
      expect.soft(body + logsOf(r).join('\n'), `${label}: the error's message is neither answered nor logged`).not.toContain('SECRET-DETAIL');
      fits(label, ROUTE, r);
    }
  });

  test('AC-6 A row held to a missing settings version (INTERVIEW_TYPES or another type) answers null numbers; the list still answers 200 with every other row right', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = withMissingVersions();
    const r = list(C.recruiter, { stage: 'INTERVIEW' }, t);
    ok(r, 'the list with two broken rows');
    for (const id of Object.keys(MISSING_CANDS)) expect.soft(nums(byId(r, id)), `${id}: null and null`).toEqual([null, null]);
    for (const [id, want] of Object.entries(WANT)) expect.soft(nums(byId(r, id)), `${id}: still ${want[0]} of ${want[1]}`).toEqual(want);
    fits('AC-6 missing', ROUTE, r);
  });

  test('AC-7 api/openapi.yaml: CandidateRow has interviews_done and interviews_required (integer, minimum 0, nullable) and offer_sent (boolean, nullable, Recruiters only), all required; the app\'s types follow; POST /v1/candidates answers them null and its candidate equals the list row', async ({}, testInfo) => {
    once(testInfo.project.name);
    const row = (doc() as any)?.components?.schemas?.CandidateRow;
    expect(row, 'CandidateRow is in the file').toBeTruthy();
    for (const k of NEW_KEYS) expect.soft(row.required, `${k} is required`).toContain(k);
    for (const k of ['interviews_done', 'interviews_required']) {
      const p = row.properties?.[k] ?? {};
      expect.soft([p.type, p.minimum, p.nullable], `${k}: integer, minimum 0, nullable`).toEqual(['integer', 0, true]);
    }
    const o = row.properties?.offer_sent ?? {};
    expect.soft([o.type, o.nullable], 'offer_sent: boolean, nullable').toEqual(['boolean', true]);
    expect.soft(String(o.description ?? ''), 'offer_sent says who gets it').toMatch(/Recruiters only/i);
    expect.soft(row.additionalProperties, 'CandidateRow stays closed').toBe(false);
    const ck = checker(doc());
    const good = { candidates: [], counts: { all: 0, mine: 0, overdue: 0, due_soon: 0, not_hired: 0 } };
    const base = { id: 'CAND-X', name: 'A B', stage: 'INTERVIEW', stage_entered_at: null, due_at: null, sla_status: null, role_id: null, role_title: null, level: null, applied_at: null, hiring_manager_id: null, mine: false, not_hired_pending: null, interviews_done: 1, interviews_required: 2, offer_sent: null };
    const s200 = answerSchema(doc(), ROUTE, 200);
    expect.soft(ck.check(s200, { ...good, candidates: [base] }), 'a right row passes').toEqual([]);
    for (const [label, bad] of [['no offer_sent', (({ offer_sent: _o, ...x }) => x)(base)], ['a negative count', { ...base, interviews_done: -1 }], ['a text count', { ...base, interviews_required: '2' }], ['offer_sent as text', { ...base, offer_sent: 'SENT' }], ['the offer state as a key', { ...base, offer_state: 'SENT' }]] as const) {
      expect.soft(ck.check(s200, { ...good, candidates: [bad] }).length > 0, `${label} fails the file`).toBe(true);
    }
    const dts = readFileSync(join(ROOT, 'pepla-web', 'src', 'app', 'core', 'api', 'openapi.d.ts'), 'utf8');
    const block = /CandidateRow: \{([\s\S]*?)\n {8}\};/.exec(dts)?.[1] ?? '';
    expect.soft(block, 'openapi.d.ts is regenerated: interviews_done').toMatch(/interviews_done: number \| null;/);
    expect.soft(block, 'interviews_required').toMatch(/interviews_required: number \| null;/);
    expect.soft(block, 'offer_sent').toMatch(/offer_sent: boolean \| null;/);
    // The add answer.
    const t = world();
    const add = runRoute('createCandidate', 'POST /v1/candidates', C.recruiter, { body: { first_name: 'Nh298', last_name: 'Added', email: 'nh298.added@example.test', role_id: R.fleet }, headers: { 'Idempotency-Key': `nh298-add-${process.pid}` } }, t);
    expect(statusOf(add), `201 (${say(add)})`).toBe(201);
    const cand = bodyOf(add)?.candidate ?? {};
    expect.soft([cand.interviews_done, cand.interviews_required, cand.offer_sent], 'the new candidate: all three null').toEqual([null, null, null]);
    for (const k of NEW_KEYS) expect.soft(k in cand, `${k} is present`).toBe(true);
    const listed = byId(list(C.recruiter, {}, add.tables), bodyOf(add)?.candidateId);
    expect.soft(cand, 'the add answer\'s candidate equals the list row').toEqual(listed);
    fits('AC-7 add', 'POST /v1/candidates', add);
  });

  test('AC-8 Terraform, judged on this change: getCandidates\' policy gains exactly GetItem on the state table and GetItem on the config table and loses nothing; no wildcard; no other role, policy or resource changes; no table item; the permission check passes', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const base = baseCommit();
    const changed = changedFiles(base);
    test.skip(!changed.includes('lambda/shared/recruitment-actions/candidate-list.mjs'), 'this change does not touch the list, so it is not NH-298\'s build');
    expect(changed.filter((f) => /^(infra|talent-flow-infra)\//.test(f) && f !== 'talent-flow-infra/talent-flow-iam.tf'), 'Terraform changes only in talent-flow-iam.tf').toEqual([]);
    const STATE_GET = /^Allow dynamodb:GetItem arn:aws:dynamodb:af-south-1:(?:\d{12}|\$\{var\.aws_account_id\}):table\/(?:\$\{local\.tf_table_state\}|talent-flow-state) null$/;
    const CONFIG_GET = /^Allow dynamodb:GetItem arn:aws:dynamodb:af-south-1:(?:\d{12}|\$\{var\.aws_account_id\}):table\/(?:\$\{local\.tf_table_config\}|talent-flow-config) null$/;
    for (const stack of STACKS) {
      const was = policies(filesAt(base, stack));
      const is = policies(filesNow(stack));
      for (const [label, p] of is) {
        const before = was.get(label);
        if (stack === 'talent-flow-infra' && label === 'get_candidates') {
          expect(before, 'getCandidates\' policy is there at the base').toBeTruthy();
          const gained = p.lines.filter((l) => !before!.lines.includes(l));
          const lost = before!.lines.filter((l) => !p.lines.includes(l));
          expect.soft(gained.filter((l) => !STATE_GET.test(l) && !CONFIG_GET.test(l)), 'getCandidates gains nothing but the two GetItem lines').toEqual([]);
          expect.soft([p.lines.filter((l) => STATE_GET.test(l)).length, p.lines.filter((l) => CONFIG_GET.test(l)).length], 'GetItem on the state table and on the config table, once each').toEqual([1, 1]); // child lock nh-298.2 (NH-301 step A): the two lines are there once each, added by this change or already on develop
          expect.soft(lost, 'getCandidates loses nothing').toEqual([]);
          for (const l of p.lines) if (!/ xray:/.test(l)) expect.soft(l.split(' ')[2], `${l}: no wildcard`).not.toMatch(/^\*$|table\/\*|index\/\*|\/\*$/);
          expect.soft(p.lines.filter((l) => / dynamodb:GetItem /.test(l) && /\/index\//.test(l)), 'no GetItem on an index').toEqual([]);
        } else {
          expect.soft(p.lines, `${stack} ${label}: unchanged`).toEqual(before?.lines ?? ['(new policy)']);
        }
      }
      const rb = resources(filesAt(base, stack));
      const rn = resources(filesNow(stack));
      expect.soft([...rn.keys()].filter((k) => !rb.has(k)), `${stack}: no new resource`).toEqual([]);
      expect.soft([...rb.keys()].filter((k) => !rn.has(k)), `${stack}: no resource removed`).toEqual([]);
      for (const [k, v] of rn) if (/^aws_iam_(role|policy|role_policy_attachment)\.|^aws_lambda_function\.|^aws_kms_key\./.test(k)) expect.soft(v, `${stack} ${k}: unchanged`).toBe(rb.get(k));
      expect.soft([...rn.keys()].filter((k) => k.startsWith('aws_dynamodb_table_item.')), `${stack}: no table item`).toEqual([]);
    }
    let out = '';
    let status = 0;
    try { out = execFileSync('python3', [join(ROOT, 'scripts', 'ci', 'check-permissions.py'), '--mode', 'enforce', '--base-ref', base], { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }); } catch (e) {
      const err = e as { status?: number; stdout?: string; stderr?: string };
      status = err.status ?? 1;
      out = `${err.stdout ?? ''}${err.stderr ?? ''}`;
    }
    expect.soft(status, `scripts/ci/check-permissions.py --mode enforce passes:\n${out.slice(-1500)}`).toBe(0);
    expect.soft(out.split('\n').filter((l) => /^(missing|key missing)\b/.test(l) && /getCandidates/.test(l)), 'no missing or key-missing line for getCandidates').toEqual([]);
  });

  test('AC-13a The AI chats see nothing new: nalekoAiChat\'s list_candidates answer has none of the three fields and offer_sent reaches no model input; talentFlowAiChat\'s answer is its fields as today; a failed new read in either tool is UNAVAILABLE, never a thrown error', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(6 * 60_000);
    // ASK-REC-02's world with the SENT offer's live-offer lock, so the list reads it (and the Interview candidates have interview rows).
    const base = askWorld();
    const hasLock = rowsOf(base, TABLE.state).some((x) => x['PK'] === `TENANT#${A}#OFFER_LIVE#${AQ.sentC}`);
    const t = hasLock ? base : withRows(base, [liveLock(A, AQ.sentC, AQO.sent)]);
    const script: ModelScript = { answers: [{ tools: [{ name: 'list_candidates', input: { limit: 20 } }] }, { text: 'Here is what I found.' }] };
    const screen = runRoute('getCandidates', ROUTE, C.recruiter, { query: { limit: '20' } }, t);
    // What the list itself sends there (so the chats' answers are judged against a list that does carry the fields).
    void screen;
    for (const [label, run] of [['nalekoAiChat', () => askOnboarding('r1', script, { tables: t })], ['talentFlowAiChat', () => ask('r1', script, { tables: t })]] as const) {
      const r = run();
      expect(r.error, `${label}: no throw (${r.error?.message})`).toBeUndefined();
      expect(statusOf(r as any), `${label}: 200`).toBe(200);
      const got = resultOf(r, 'list_candidates');
      expect(got.length, `${label}: list_candidates answered`).toBe(1);
      const rows = (got[0]?.candidates ?? []) as any[];
      expect(rows.length, `${label}: rows came back`).toBeGreaterThan(0);
      expect(rows.some((x) => x.stage === 'INTERVIEW') && rows.some((x) => x.stage === 'OFFER'), `${label}: Interview and Offer rows among them`).toBe(true);
      for (const x of rows) for (const k of NEW_KEYS) expect.soft(k in x, `${label} ${x.id}: no ${k}`).toBe(false);
      expect.soft(modelInput(r).includes('offer_sent'), `${label}: the text offer_sent is in no model input`).toBe(false);
      expect.soft(/interviews_(done|required)/.test(modelInput(r)), `${label}: nor the interview numbers`).toBe(false);
      if (label === 'talentFlowAiChat') {
        const allowed = new Set(['id', 'name', 'stage', 'role_id', 'role_title', 'level', 'sla_status', 'due_at', 'stage_entered_at', 'applied_at', 'mine', 'not_hired_pending']);
        expect.soft([...new Set(rows.flatMap((x) => Object.keys(x)))].filter((k) => !allowed.has(k)), `${label}: exactly its fields (CANDIDATE_FIELDS and not_hired_pending)`).toEqual([]);
      } else {
        const listed = runRoute('getCandidates', ROUTE, C.recruiter, { query: { limit: '20' } }, t);
        void listed;
        const keys = new Set(rows.flatMap((x) => Object.keys(x)));
        for (const k of ROW_KEYS.filter((y) => !['source'].includes(y))) expect.soft(keys.has(k), `${label}: today's key ${k} is still there`).toBe(true);
      }
      // A failed new read: the first lock read of the turn.
      const fail = { service: 'dynamodb', ops: ['GetItem'], nth: nthLockRead(r), name: 'ProvisionedThroughputExceededException', message: 'SECRET-DETAIL nh298 chat' };
      expect(fail.nth, `${label}: the turn read a lock`).toBeGreaterThan(0);
      const f = label === 'nalekoAiChat' ? askOnboarding('r1', script, { tables: t, fail }) : ask('r1', script, { tables: t, fail });
      expect.soft(f.error, `${label}, failed read: no throw`).toBeUndefined();
      const res = toolResults(f).filter((x) => x.name === 'list_candidates');
      // The tool itself answers { error_code: 'UNAVAILABLE' } (spec D-298.8), not the chat loop's fallback for a thrown tool call.
      expect.soft(res.map((x) => [x.result?.error_code ?? null, x.isError]), `${label}, failed read: the tool answers error_code UNAVAILABLE, not a thrown call`).toEqual([['UNAVAILABLE', false]]);
      expect.soft(modelInput(f).includes('SECRET-DETAIL'), `${label}, failed read: the error's text reaches no model`).toBe(false);
    }
  });
});

/** The position (1-based, among GetItem calls) of the first lock read of a run; 0 when there is none. */
function nthLockRead(r: { calls: any[] }): number {
  const gets = r.calls.filter((c) => c.service === 'dynamodb' && c.op === 'GetItem');
  const i = gets.findIndex((c) => /#OFFER_LIVE#/.test(JSON.stringify(c.input?.Key ?? {})));
  return i + 1;
}

// ================================================================ screen

type Fx = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null };
const main = (page: Page): Locator => page.locator('main');
const h1 = (page: Page): Locator => page.locator('main h1').first();
async function openBoard(fx: Fx, role = 'role-fleet', title = 'Fleet controller'): Promise<Locator> {
  await fx.page.goto(`/hire/pipeline?role=${role}&view=board`);
  await expect(h1(fx.page)).toHaveText(title);
  await expect(main(fx.page).locator('.pp-pipeline').first()).toBeVisible();
  return main(fx.page);
}
async function lineOf(scope: Locator, name: string, stage: string): Promise<Locator> {
  await showStage(scope, stage);
  const c = card(scope, name);
  await expect(c, `${name} is on the ${stage} column`).toHaveCount(1);
  return c.locator('.pp-person__meta').first();
}
const moveBtn = (scope: Locator, name: string) => scope.getByRole('button', { name: `Move ${name.split(' ')[0]}`, exact: true });
const listAnswer = (page: Page, role: string) => page.waitForResponse((r) => r.request().method() === 'GET' && /\/v1\/candidates$/.test(new URL(r.url()).pathname) && new URL(r.url()).searchParams.get('role_id') === role);
const setCand = (hire: HireFake, id: string, change: Record<string, unknown>) => {
  const c = hire.world.cands.find((x) => x.id === id);
  if (!c) throw new Error(`no fake candidate ${id}`);
  Object.assign(c, change);
};

test.describe('NH-298 screen: the board card line', () => {
  test.beforeEach(noBackendOnly);

  test('AC-9 The kit\'s lines: Bongani "2 of 3 interviews", Tendai "1 of 2 interviews", Kagiso "Offer sent"; Applied and Screening as today; no undefined, null or NaN on any card', async ({ page, signIn, cognito, modules, hire }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire };
    await enter(page, signIn, cognito, modules, hire, WHO.recruiterA);
    const scope = await openBoard(fx);
    for (const [name, stage, line] of [
      ['Amahle Dlamini', 'Applied', /^Referral$/], ['Tariro Moyo', 'Screening', /^Day \d+$/], ['Ayanda Mkhize', 'Screening', /^Day \d+$/],
      ['Bongani Mthembu', 'Interview', /^2 of 3 interviews$/], ['Tendai Ncube', 'Interview', /^1 of 2 interviews$/], ['Kagiso Molefe', 'Offer', /^Offer sent$/],
    ] as const) {
      await expect(await lineOf(scope, name, stage), `${name}'s line, exactly`).toHaveText(line);
      await expect(card(scope, name), `${name}: no undefined, null or NaN`).not.toContainText(/undefined|null|NaN/);
    }
    // The other roles' boards: Pule 1 of 2 at Interview, Dineo's draft offer reads "Offer", Vusi 0 of 2.
    const wh = await openBoard(fx, 'role-warehouse', 'Warehouse supervisor');
    await expect(await lineOf(wh, 'Pule Maseko', 'Interview')).toHaveText(/^1 of 2 interviews$/);
    await expect(await lineOf(wh, 'Dineo Kruger', 'Offer'), 'a draft offer: "Offer"').toHaveText(/^Offer$/);
    const ac = await openBoard(fx, 'role-accountant', 'Senior accountant');
    await expect(await lineOf(ac, 'Vusi Naidoo', 'Interview')).toHaveText(/^0 of 2 interviews$/);
  });

  test('AC-9 The cases the kit does not draw: 0 required or null numbers keep "Day {n}" (never "0 of 0 interviews"); 1 of 1 reads "1 of 1 interviews"; an offer not sent, or no offer fact (null), keeps "Offer"', async ({ page, signIn, cognito, modules, hire }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire };
    setCand(hire!, 'cand-bongani', { interviews_done: 0, interviews_required: 0 });
    setCand(hire!, 'cand-tendai', { interviews_required: null });
    setCand(hire!, 'cand-kagiso', { offer_sent: null }); // its offer is SENT, but the list sends no offer fact (what a hiring manager gets)
    setCand(hire!, 'cand-w3', { interviews_done: 1, interviews_required: 1 });
    setCand(hire!, 'cand-w4', { offer_state: 'APPROVED' });
    await enter(page, signIn, cognito, modules, hire, WHO.recruiterA);
    const scope = await openBoard(fx);
    await expect(await lineOf(scope, 'Bongani Mthembu', 'Interview'), 'none required: "Day {n}" (W-298.2)').toHaveText(/^Day \d+$/);
    await expect(await lineOf(scope, 'Tendai Ncube', 'Interview'), 'null numbers: "Day {n}"').toHaveText(/^Day \d+$/);
    await expect(await lineOf(scope, 'Kagiso Molefe', 'Offer'), 'offer_sent null: "Offer" (the line comes from offer_sent alone)').toHaveText(/^Offer$/);
    await expect(main(page), 'never "0 of 0 interviews"').not.toContainText('0 of 0');
    const wh = await openBoard(fx, 'role-warehouse', 'Warehouse supervisor');
    await expect(await lineOf(wh, 'Pule Maseko', 'Interview'), 'one required, done: "1 of 1 interviews" (W-298.1)').toHaveText(/^1 of 1 interviews$/);
    await expect(await lineOf(wh, 'Dineo Kruger', 'Offer'), 'an approved offer not yet sent: "Offer" (W-298.3)').toHaveText(/^Offer$/);
    for (const s of [scope, wh]) await expect(s.locator('.pp-pipeline__card').filter({ hasText: /undefined|null|NaN/ })).toHaveCount(0);
  });

  test('AC-10 The fake list sends what the real list sends: numbers only at Interview, offer_sent only at Offer (true only for SENT), null elsewhere, never the offer state; its answers pass api/openapi.yaml', async ({ page, signIn, cognito, modules, hire }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire };
    // Server-side numbers on rows that are not at Interview must not travel.
    setCand(hire!, 'cand-amahle', { interviews_done: 1, interviews_required: 2, offer_state: 'SENT' });
    setCand(hire!, 'cand-kagiso', { interviews_done: 2, interviews_required: 2 });
    await enter(page, signIn, cognito, modules, hire, WHO.recruiterA);
    const got = listAnswer(page, 'role-fleet');
    await openBoard(fx);
    const body = await (await got).json();
    const row = (id: string) => (body?.candidates ?? []).find((x: any) => x?.id === id);
    const three = (id: string) => [row(id)?.interviews_done, row(id)?.interviews_required, row(id)?.offer_sent];
    expect.soft(three('cand-bongani'), 'Bongani: 2, 3, null').toEqual([2, 3, null]);
    expect.soft(three('cand-tendai'), 'Tendai: 1, 2, null').toEqual([1, 2, null]);
    expect.soft(three('cand-kagiso'), 'Kagiso at Offer: no numbers, offer_sent true').toEqual([null, null, true]);
    expect.soft(three('cand-amahle'), 'Amahle at Applied: all null, whatever is stored').toEqual([null, null, null]);
    expect.soft(three('cand-tariro'), 'Tariro at Screening: all null').toEqual([null, null, null]);
    for (const x of body?.candidates ?? []) for (const k of NEW_KEYS) expect.soft(k in x, `${x.id}: ${k} present`).toBe(true);
    expect.soft(JSON.stringify(body), 'the offer state never travels').not.toMatch(/offer_state|"SENT"|"DRAFT"/);
    const wh = listAnswer(page, 'role-warehouse');
    await openBoard(fx, 'role-warehouse', 'Warehouse supervisor');
    const b2 = await (await wh).json();
    expect.soft((b2?.candidates ?? []).find((x: any) => x?.id === 'cand-w4')?.offer_sent, 'Dineo\'s DRAFT: false').toBe(false);
    expect(hire!.contractErrors, 'every fake answer passes the file').toEqual([]);
  });

  test('AC-11 No new request: opening and reloading the board sends one list read each time and nothing else per card (no /v1/offers, no record or interview read)', async ({ page, signIn, cognito, modules, hire }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire };
    const seen: string[] = [];
    page.on('request', (r) => { const u = new URL(r.url()); if (r.method() !== 'OPTIONS' && /\/v1\//.test(u.pathname)) seen.push(`${r.method()} ${u.pathname}${u.searchParams.get('role_id') ? `?role_id=${u.searchParams.get('role_id')}` : ''}`); });
    await enter(page, signIn, cognito, modules, hire, WHO.recruiterA);
    const from = seen.length;
    await openBoard(fx);
    await quiet(page);
    await page.reload();
    await expect(h1(page)).toHaveText('Fleet controller');
    await quiet(page);
    const board = seen.slice(from);
    expect.soft(board.filter((x) => /\/v1\/offers/.test(x)), 'no offers read').toEqual([]);
    expect.soft(board.filter((x) => /\/v1\/candidates\/[^/?]+/.test(x)), 'no per-card candidate, interview or record read').toEqual([]);
    expect.soft(board.filter((x) => /\/v1\/interviews/.test(x)), 'no interview read').toEqual([]);
    expect.soft(board.filter((x) => x === 'GET /v1/candidates?role_id=role-fleet').length, 'one list read per load (two loads)').toBe(2);
  });

  test('AC-12 Phone: at 390 wide the longer lines sit fully inside their cards, no card scrolls sideways, and each card\'s Move button is visible and not under the top bar', async ({ page, signIn, cognito, modules, hire }) => {
    test.skip(!phone(), 'Phone only (390 wide).');
    const fx: Fx = { page, signIn, cognito, modules, hire };
    await enter(page, signIn, cognito, modules, hire, WHO.recruiterA);
    const scope = await openBoard(fx);
    for (const [name, stage] of [['Bongani Mthembu', 'Interview'], ['Tendai Ncube', 'Interview'], ['Kagiso Molefe', 'Offer']] as const) {
      const line = await lineOf(scope, name, stage);
      const c = card(scope, name);
      await c.scrollIntoViewIfNeeded();
      const [lb, cb] = [await line.boundingBox(), await c.boundingBox()];
      expect(lb && cb, `${name}: the line and the card have a size`).toBeTruthy();
      expect.soft(lb!.x >= cb!.x - 1 && lb!.x + lb!.width <= cb!.x + cb!.width + 1, `${name}: the line is inside its card sideways`).toBe(true);
      expect.soft(await line.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), `${name}: the line is not cut`).toBe(true);
      expect.soft(await c.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), `${name}: the card does not scroll sideways`).toBe(true);
      expect.soft(await phoneProblems(page, [[`${name}'s line`, line], [`${name}'s Move button`, moveBtn(scope, name)]]), `${name}: nothing cut off or under the top bar`).toEqual([]);
      await expect(moveBtn(scope, name), `${name}'s Move button`).toBeVisible();
    }
  });
});

// ================================================================ AC-13 the dev seed and the one dev test

type DevIds = { role: string; roleTitle: string; interviewCandidate: string; interviewFirst: string; interviewLast: string; interview: string; interviewType: string; offerCandidate: string; offerFirst: string; offerLast: string; offer: string; drafter: string; drafterName: string };
const devIds = (): DevIds => JSON.parse(readFileSync(join(__dirname, 'support', 'nh-298', 'dev-ids.json'), 'utf8')) as DevIds;

test.describe('NH-298 AC-13 the dev seed and pepla-dev', () => {
  test('AC-13 pepla-dev seed (text): seed_nh298 exists, main() calls it, it reads support/nh-298/dev-ids.json, writes with PutItem only, never touches the settings table, and its ids are its own', async ({}, testInfo) => {
    once(testInfo.project.name);
    const src = readFileSync(join(ROOT, 'scripts', 'ci', 'seed-dev.py'), 'utf8');
    const fn = /\ndef seed_nh298\(ddb, tenant_id: str\) -> int:\n([\s\S]*?)\n(?=def |\S)/.exec(src)?.[1] ?? '';
    expect(fn, 'seed_nh298 is there').not.toBe('');
    expect(/\n\s+seed_nh298\(ddb, tid\)/.test(src), 'main() calls it for company A').toBe(true);
    expect(fn, 'it reads its own ids file').toContain('"nh-298" / "dev-ids.json"');
    expect(fn, 'writes with PutItem only (no update, delete, scan or batch)').not.toMatch(/update_item|delete_item|\.scan\(|batch_write|transact/);
    expect(fn, 'never touches the settings table').not.toMatch(/talent-flow-config|CONFIG#/);
    const ids = devIds();
    expect(ids.interviewCandidate, 'candidate ids fit ^CAND-[0-9A-Z]{26}$').toMatch(/^CAND-[0-9A-Z]{26}$/);
    expect(ids.offerCandidate).toMatch(/^CAND-[0-9A-Z]{26}$/);
    expect(src.split(ids.role).length - 1, 'the role id is this seed\'s alone (it appears only through dev-ids.json)').toBe(0);
  });

  test('AC-13 pepla-dev seed, run for real against a fake DynamoDB: the role, an Interview candidate with one COMPLETED interview, an Offer candidate with a SENT offer expiring about 60 days out and its lock; a second run writes the same rows', async ({}, testInfo) => {
    once(testInfo.project.name);
    const ids = devIds();
    const r1 = runSeed({ 'talent-flow-state': [], 'talent-flow-roles': [] } as never, 'seed_nh298', [A]);
    expect(r1.code, `the seed function ran (${r1.stderr.slice(-500)})`).toBe(0);
    expect(r1.calls.filter((c) => c.op !== 'PutItem').map((c) => c.op), 'PutItem only').toEqual([]);
    const S = (x: any, k: string) => x?.[k]?.S ?? x?.[k]?.N;
    const state = (r1.tables['talent-flow-state'] ?? []) as any[];
    const at = (pk: string, sk: string) => state.find((x) => S(x, 'PK') === pk && S(x, 'SK') === sk);
    const iv = at(`CANDIDATE#${ids.interviewCandidate}`, 'SAGA');
    expect([S(iv, 'currentStage'), S(iv, 'tenant_id'), S(iv, 'role_id'), S(iv, 'positionLevel')], 'the Interview candidate of A on the seeded role, MID').toEqual(['INTERVIEW', A, ids.role, 'MID']);
    expect(iv?.['settingVersions'], 'no settingVersions').toBeUndefined();
    expect(iv?.['hiringManagerId'], 'no hiring manager').toBeUndefined();
    const ivRow = at(`CANDIDATE#${ids.interviewCandidate}`, `INTERVIEW#${ids.interview}`);
    expect([S(ivRow, 'status'), S(ivRow, 'interviewType'), S(ivRow, 'tenant_id')], 'one COMPLETED interview of the named type').toEqual(['COMPLETED', ids.interviewType, A]);
    const oc = at(`CANDIDATE#${ids.offerCandidate}`, 'SAGA');
    expect([S(oc, 'currentStage'), S(oc, 'tenant_id'), S(oc, 'role_id')], 'the Offer candidate').toEqual(['OFFER', A, ids.role]);
    const offer = at(`OFFER#${ids.offer}`, 'OFFER');
    expect([S(offer, 'state'), S(offer, 'candidate_id'), S(offer, 'tenant_id'), S(offer, 'drafted_by')], 'a SENT offer of A for that candidate, drafted by the seed id').toEqual(['SENT', ids.offerCandidate, A, ids.drafter]);
    const days = (Date.parse(String(S(offer, 'expiry_date'))) - Date.now()) / 86_400_000;
    expect(days > 55 && days < 62, `it expires about 60 days from the run (${days.toFixed(1)})`).toBe(true);
    expect(Date.parse(String(S(offer, 'start_date'))) > Date.parse(String(S(offer, 'expiry_date'))), 'it starts after it expires').toBe(true);
    const lock = at(`TENANT#${A}#OFFER_LIVE#${ids.offerCandidate}`, 'LOCK');
    expect([S(lock, 'live_offer_id'), S(lock, 'tenant_id')], 'the lock names the offer').toEqual([ids.offer, A]);
    const role = ((r1.tables['talent-flow-roles'] ?? []) as any[]).find((x) => S(x, 'sk') === `ROLE#${ids.role}`);
    expect([S(role, 'job_title'), S(role, 'tenant_id'), S(role, 'status')], 'its own open role').toEqual([ids.roleTitle, A, 'OPEN']);
    const r2 = runSeed(r1.tables as never, 'seed_nh298', [A]);
    expect(r2.code).toBe(0);
    const strip = (t: any[]) => JSON.stringify(t.map((x) => ({ ...x, expiry_date: undefined, start_date: undefined })));
    expect(strip(r2.tables['talent-flow-state'] as any[]), 'a second run writes the same rows').toBe(strip(state));
  });

  test('AC-13 @pepla-dev The seeded Offer candidate\'s card reads "Offer sent"; the seeded Interview candidate\'s line equals "{done} of {total} interviews" from its own record (or "Day {n}" when it needs none); the list answered 200', async ({ page, signIn, hr }) => {
    test.skip(!ON_DEV, 'Runs on pepla-dev only (seeded by seed-dev.py seed_nh298).');
    test.skip(test.info().project.name !== 'desktop-1280', 'Once per run, at 1280 (desktop only; the test only reads).');
    const ids = devIds();
    await signIn.open();
    await signIn.signInAs(hr);
    await expect(page).toHaveURL('/hr');
    const listed = listAnswer(page, ids.role);
    await page.goto(`/hire/pipeline?role=${encodeURIComponent(ids.role)}&view=board`);
    await expect(h1(page)).toHaveText(ids.roleTitle);
    const l = await listed;
    expect(l.status(), 'the list answered 200 (no AccessDenied on the new reads)').toBe(200);
    const scope = main(page);
    await expect(await lineOf(scope, `${ids.offerFirst} ${ids.offerLast}`, 'Offer'), 'the SENT offer: "Offer sent"').toHaveText(/^Offer sent$/);
    const recordAnswer = page.waitForResponse((r) => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith(`/v1/candidates/${ids.interviewCandidate}`));
    await page.goto(`/hire/candidates/${ids.interviewCandidate}`);
    const rec = await (await recordAnswer).json();
    const done = rec?.interviews_done, total = rec?.interviews_required;
    expect(typeof total, `the record gives the numbers (${JSON.stringify([done, total])})`).toBe('number');
    await page.goto(`/hire/pipeline?role=${encodeURIComponent(ids.role)}&view=board`);
    await expect(h1(page)).toHaveText(ids.roleTitle);
    const want = total >= 1 ? new RegExp(`^${done} of ${total} interviews$`) : /^Day \d+$/;
    await expect(await lineOf(main(page), `${ids.interviewFirst} ${ids.interviewLast}`, 'Interview'), `the Interview card reads ${want}`).toHaveText(want);
  });
});

void [ASK_REPO, LOCK_V1, IV_CANDS, SUB, plain];
