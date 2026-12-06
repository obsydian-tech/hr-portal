import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO } from './support/rec-14/lambda-harness';
import { answerSchema, checker, readDoc } from './support/rec-14/schema';
import { OFFER, draftRows, evaluate, liveLock, monitor, offerRowOf, withRows } from './support/rec-09/world';
import { checkIns, pass, world as world17, K as K17 } from './support/rec-17/world';
import {
  A, B, C, D, EXPIRY_THU, FAIL_MESSAGE, FAIL_NAME, K, MANAGE_DRAFTS, SCENARIO_NEEDS_SAGA, SCENARIO_TITLES, TABLE, W,
  bodyOf, callLine, failSaga, fill, flagTitles, isSagaGet, list, listed, logLines, recordOf, runScenario, sagaGets, sagaOf, sagaTouches,
  scenarioWorld, statusOf, titleOf, withDrafts, withSaga, world,
  type Recorded, type Run, type Tables,
} from './support/nh-343/world';

/**
 * NH-343 (G-19, leftover of NH-324 REC-UI-05 item 3): a reminder draft on "Waiting for you" carries the approved flag title of the rule that
 * made it. Amber. Server only: GET /v1/drafts adds an optional `title`, filled when the list is read from lambda/shared/flag-titles.mjs and
 * the row's stored rule_id; one OpenAPI line. Spec: onboarding-cards/specs/NH-343.md (D-343.1 to D-343.7; spec check round 1 passed on
 * condition, AC-5 line fixed). Lock acceptance-lock/nh-343. A new file: no locked file is edited.
 *
 * Lambda tests: the real manageDrafts runs in a fresh Node process each call against REC-14's fake AWS over REC-09's world (companies A and
 * B), with draft rows written in the engine's shape (support/nh-343/world.ts) and, in AC-1 and AC-2, drafts the real rules engine made
 * (REC-17's quiet check-in, REC-09's offer reminder). Fixed clock. Nothing calls AWS or any AI. Each test runs once, at 1280. No dev test
 * (D-343.5): the existing rec-09, rec-17 and rec-ui-05 dev tests are read after merge.
 *
 * Pinned by the test writer where the spec leaves a choice:
 *  - D-T-343.1  The expected titles of AC-3 are filled by the test's own hand from FLAG_TITLES as the shared file holds it at run time, so a
 *               later approved wording change moves no line here. AC-1 and AC-2 pin the texts the spec itself writes out.
 *  - D-T-343.2  "Missing value" includes an empty or missing candidate_name for a {name} title (rule 4), and a stage that normaliseStage
 *               does not know. An old stage name (EVALUATION) and an old outcome (status REJECTED) go through normaliseStage, as the
 *               tiles do: "Interview" and "Not hired".
 *  - D-T-343.3  "A SAGA read" is any DynamoDB call whose input names SAGA. AC-5 allows only state-table GetItems of PK CANDIDATE#<id>,
 *               SK SAGA, at most one per distinct candidate whose title needs {day} or {stage}.
 *  - D-T-343.4  AC-5's develop answers are recorded from develop 0895ae3 in support/nh-343/develop-0895ae3.json (same world, same runs:
 *               support/nh-343/world.ts runScenario). AC-5 also checks that exactly the drafts that should carry a title do (this is the
 *               part that fails today).
 *  - D-T-343.5  "talent-flow-manage-drafts.tf is unchanged" is checked as "grants no action that develop 0895ae3's file does not", so a
 *               later card that narrows the file moves no line here (standing list line 14).
 *  - D-T-343.6  AC-6's failed read throws ProvisionedThroughputExceededException with a marked message (support/nh-343/fail-saga.mjs).
 *               The one log line names the error; the message itself, the candidate's name, address, id and the draft ids are never logged.
 *  - D-T-343.7  The text check of AC-3 looks for the eleven templates and each fixed run of two or more words in them, in the code of
 *               manageDrafts/index.mjs with comments taken out.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const read = (...p: string[]) => readFileSync(join(REPO, ...p), 'utf8');
const forged = (c: string) => ({ headers: { 'x-tenant-id': c, 'X-Tenant-Id': c, 'tenant-id': c, tenant_id: c }, query: { tenant_id: c, tenantId: c, companyId: c } });
const ok = (r: Run, what: string) => {
  expect.soft(r.error, `${what}: the handler did not throw`).toBeUndefined();
  expect.soft(statusOf(r), `${what}: 200`).toBe(200);
};
const ids = (r: Run) => listed(r).map((d) => d?.id);
const noTitle = (r: Run, id: string, what: string) => expect.soft(titleOf(r, id), `${what}: no title key (never null or "")`).toEqual([false, undefined]);
const hasTitle = (r: Run, id: string, want: string, what: string) => expect.soft(titleOf(r, id), `${what}: title "${want}"`).toEqual([true, want]);
const draftIdOf = (row: Record<string, any> | undefined) => String(row?.['SK'] ?? '').replace('DRAFT#', '');

test.describe('NH-343 draft titles on reminder cards (G-19)', () => {
  // ---------------------------------------------------------------- AC-1

  test('AC-1 Quiet drafts: RULE-QUIET-001 gives "{candidate_name} has gone quiet", RULE-QUIETSTRONG-001 "Strong candidate going quiet", with no SAGA read', async ({}, testInfo) => {
    once(testInfo.project.name);
    // A check-in draft the real rules engine made (REC-17's quiet candidate).
    const p = pass(world17(), { also: [K17.quiet] });
    const made = checkIns(p.t, K17.quiet)[0];
    expect(made, 'the engine made one check-in draft').toBeTruthy();
    expect.soft(made?.['rule_id'], 'the engine stored RULE-QUIET-001 on it').toBe('RULE-QUIET-001');
    const name = String(made?.['candidate_name'] ?? '');
    expect.soft(name.length > 0, 'the draft row has a candidate name').toBe(true);
    const e = list(W.recU, p.t);
    ok(e, 'list of the engine-made draft');
    hasTitle(e, draftIdOf(made), `${name} has gone quiet`, 'the engine-made quiet draft');
    expect.soft(sagaTouches(e).length, 'no SAGA row is read for a quiet title').toBe(0);

    // Rows in the engine's shape: two quiet drafts and one strong one on three candidates.
    const t = withDrafts(world(), [
      { id: 'drf_nh343ac1quiet1000000000001', cand: K.late, at: '2026-11-22T08:00:00.000Z', rule: 'RULE-QUIET-001', name: 'Lerato Late' },
      { id: 'drf_nh343ac1quiet2000000000001', cand: K.fine, at: '2026-11-22T09:00:00.000Z', rule: 'RULE-QUIET-001', name: 'Fine Person' },
      { id: 'drf_nh343ac1strong000000000001', cand: K.strong, at: '2026-11-22T10:00:00.000Z', rule: 'RULE-QUIETSTRONG-001', name: 'Strong Noone' },
    ]);
    const r = list(W.recU, t);
    ok(r, 'list');
    hasTitle(r, 'drf_nh343ac1quiet1000000000001', 'Lerato Late has gone quiet', 'quiet draft of Lerato Late');
    hasTitle(r, 'drf_nh343ac1quiet2000000000001', 'Fine Person has gone quiet', 'quiet draft of Fine Person (the name comes from the row)');
    hasTitle(r, 'drf_nh343ac1strong000000000001', 'Strong candidate going quiet', 'strong quiet draft');
    expect.soft(sagaTouches(r).length, 'the request makes no SAGA read for them').toBe(0);
    // The name is the draft row's candidate_name, even when the SAGA row says otherwise.
    const renamed = withSaga(t, K.late, { firstName: 'Other', lastName: 'Name' });
    hasTitle(list(W.recU, renamed), 'drf_nh343ac1quiet1000000000001', 'Lerato Late has gone quiet', 'the SAGA row\'s name plays no part');
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 Offer drafts: "Offer expires {day}" from the SAGA expiryDate as it is when the list is read; no SAGA row, no expiryDate or "soon": no title', async ({}, testInfo) => {
    once(testInfo.project.name);
    // An offer reminder draft the real engine made (REC-09's live offer for Amahle Zulu).
    const t0 = withRows(world(), [offerRowOf(OFFER.main, K.offer), liveLock(A, K.offer, OFFER.main)]);
    const e = evaluate(monitor(t0).tables, [K.offer]);
    const row = draftRows(e.tables).find((r) => r['candidate_id'] === K.offer);
    expect(row, 'the engine made an offer reminder draft').toBeTruthy();
    expect.soft(row?.['rule_id'], 'with RULE-OFFER-001').toBe('RULE-OFFER-001');
    const id = draftIdOf(row);
    const thu = withSaga(e.tables, K.offer, { expiryDate: EXPIRY_THU });
    const a = list(W.recU, thu);
    ok(a, 'list with expiry 2026-12-10');
    hasTitle(a, id, 'Offer expires Thursday', 'expiry 2026-12-10');
    expect.soft(sagaGets(a), 'one GetItem of the candidate\'s SAGA row').toEqual([K.offer]);
    // The date changes after the draft was made: the next list follows it (D-343.1).
    const fri = withSaga(thu, K.offer, { expiryDate: '2026-12-11' });
    hasTitle(list(W.recU, fri), id, 'Offer expires Friday', 'expiry moved to 2026-12-11');
    // A date with a time: the first 10 characters.
    hasTitle(list(W.recU, withSaga(thu, K.offer, { expiryDate: '2026-12-10T09:00:00.000Z' })), id, 'Offer expires Thursday', 'expiry with a time of day');
    // Missing values: no title, never "Offer expires ".
    const cases: [string, Tables][] = [
      ['no SAGA row', withSaga(thu, K.offer, null)],
      ['no expiryDate', withSaga(thu, K.offer, { expiryDate: undefined })],
      ['expiryDate "soon"', withSaga(thu, K.offer, { expiryDate: 'soon' })],
      ['expiryDate empty', withSaga(thu, K.offer, { expiryDate: '' })],
    ];
    for (const [what, t] of cases) {
      const r = list(W.recU, t);
      ok(r, what);
      expect.soft(ids(r), `${what}: the draft is still listed`).toContain(id);
      noTitle(r, id, what);
      expect.soft(JSON.stringify(bodyOf(r)), `${what}: no half title anywhere`).not.toContain('Offer expires');
    }
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 Every rule id, table-driven: the 9 candidate rules get their filled title, FEEDBACK and STRONGNO none, unknown ids none and never a 500; manageDrafts holds no title text', async ({}, testInfo) => {
    once(testInfo.project.name);
    const titles = await flagTitles();
    expect(Object.keys(titles).length, 'flag-titles.mjs holds the 11 approved titles').toBe(11);
    const PANEL_NAMED = ['RULE-FEEDBACK-001', 'RULE-STRONGNO-001'];
    const values = { name: 'Amahle Zulu', stage: 'Interview', day: 'Thursday' };
    const idFor = (i: number) => `drf_nh343ac3r${String(i).padStart(2, '0')}00000000000001`;
    const ruleIds = Object.keys(titles);
    const odd: [string, string | undefined][] = [
      ['no rule_id', undefined], ['RULE-RISK-001', 'RULE-RISK-001'], ['RULE-FASTTRACK-001', 'RULE-FASTTRACK-001'], ['RULE-MADE-UP', 'RULE-MADE-UP'],
      ['constructor', 'constructor'], ['__proto__', '__proto__'], ['toString', 'toString'], ['hasOwnProperty', 'hasOwnProperty'], ['empty', ''],
    ];
    const specs = [
      ...ruleIds.map((rule, i) => ({ id: idFor(i), cand: K.offer, at: `2026-11-22T${String(i).padStart(2, '0')}:00:00.000Z`, rule, name: 'Amahle Zulu' })),
      ...odd.map(([, rule], j) => ({ id: idFor(20 + j), cand: K.offer, at: `2026-11-22T${String(12 + j).padStart(2, '0')}:30:00.000Z`, rule, name: 'Amahle Zulu' })),
    ];
    let t = withDrafts(world(), specs);
    t = withSaga(t, K.offer, { currentStage: 'INTERVIEW', status: 'ACTIVE', expiryDate: EXPIRY_THU });
    const r = list(W.recU, t);
    ok(r, 'list with every rule id and the odd ones');
    expect.soft(ids(r).sort(), 'every draft is listed').toEqual(specs.map((s) => s.id).sort());
    ruleIds.forEach((rule, i) => {
      if (PANEL_NAMED.includes(rule)) noTitle(r, idFor(i), `${rule} (names a panel member, D-343.2)`);
      else hasTitle(r, idFor(i), fill(titles[rule]!, values), rule);
    });
    odd.forEach(([what], j) => noTitle(r, idFor(20 + j), `rule_id ${what}`));
    const all = listed(r).map((d) => d?.title).filter((x) => x !== undefined).map(String);
    expect.soft(all.filter((x) => /INTERVIEW|[{}]/.test(x)), 'no title shows a stage code or a placeholder').toEqual([]);
    expect.soft(sagaGets(r).length <= 1, `one candidate: at most one SAGA GetItem (got ${sagaGets(r).length})`).toBe(true);

    // Stage values go through normaliseStage, as the tiles do; an unknown stage gives no title.
    const SLA = 'drf_nh343ac3sla000000000000001';
    const slaWorld = (change: Record<string, unknown>) => withSaga(withDrafts(world(), [{ id: SLA, cand: K.iv, at: '2026-11-22T08:00:00.000Z', rule: 'RULE-SLA-001', name: 'Ivy Interview' }]), K.iv, change);
    const stages: [string, Record<string, unknown>, string | null][] = [
      ['APPLIED', { currentStage: 'APPLIED', status: 'ACTIVE' }, fill(titles['RULE-SLA-001']!, { ...values, stage: 'Applied' })],
      ['old name EVALUATION', { currentStage: 'EVALUATION', status: 'ACTIVE' }, fill(titles['RULE-SLA-001']!, { ...values, stage: 'Interview' })],
      ['old outcome REJECTED', { currentStage: 'INTERVIEW', status: 'REJECTED' }, fill(titles['RULE-SLA-001']!, { ...values, stage: 'Not hired' })],
      ['unknown stage', { currentStage: 'MOON', status: 'ACTIVE' }, null],
      ['no stage', { currentStage: undefined, status: 'ACTIVE' }, null],
    ];
    for (const [what, change, want] of stages) {
      const s = list(W.recU, slaWorld(change));
      ok(s, `stage ${what}`);
      if (want === null) noTitle(s, SLA, `stage ${what}`);
      else hasTitle(s, SLA, want, `stage ${what}`);
    }
    // A {name} title with an empty name on the row: no title (rule 4).
    const noName = list(W.recU, withDrafts(world(), [
      { id: 'drf_nh343ac3noname000000000001', cand: K.late, at: '2026-11-22T08:00:00.000Z', rule: 'RULE-QUIET-001', name: '' },
      { id: 'drf_nh343ac3noname200000000001', cand: K.late, at: '2026-11-22T09:00:00.000Z', rule: 'RULE-DECISION-001', name: '' },
    ]));
    ok(noName, 'empty names');
    noTitle(noName, 'drf_nh343ac3noname000000000001', 'RULE-QUIET-001 with an empty candidate_name');
    noTitle(noName, 'drf_nh343ac3noname200000000001', 'RULE-DECISION-001 with an empty candidate_name');

    // Text check: the titles come from the shared file only (D-T-343.7).
    const src = read('lambda', 'manageDrafts', 'index.mjs');
    expect.soft(/from\s+['"]\.\.\/shared\/flag-titles\.mjs['"]|import\(\s*['"]\.\.\/shared\/flag-titles\.mjs['"]\s*\)/.test(src), 'manageDrafts/index.mjs imports ../shared/flag-titles.mjs').toBe(true);
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.replace(/(^|[^:'"`])\/\/.*$/, '$1')).join('\n');
    const runs = Object.values(titles).flatMap((tpl) => [tpl, ...tpl.split(/\{[a-z]+\}/).map((s) => s.replace(/^[\s:]+|\s+$/g, '')).filter((s) => s.split(/\s+/).length >= 2)]);
    expect.soft([...new Set(runs)].filter((s) => code.includes(s)), 'manageDrafts holds none of the title texts').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 Company walk: a SAGA row of company B gives A\'s draft no title and no value; B never lists A\'s drafts; A naming B gets A\'s titles only', async ({}, testInfo) => {
    once(testInfo.project.name);
    const A_SLA = 'drf_nh343ac4asla00000000000001';
    const A_OFFER = 'drf_nh343ac4aoffer000000000001';
    const A_OWN = 'drf_nh343ac4aown0000000000001';
    const B_OFFER = 'drf_nh343ac4boffer000000000001';
    let t = withDrafts(world(), [
      { id: A_SLA, cand: K.late, at: '2026-11-22T08:00:00.000Z', rule: 'RULE-SLA-001', name: 'Lerato Late' },
      { id: A_OFFER, cand: K.late, at: '2026-11-22T09:00:00.000Z', rule: 'RULE-OFFER-001', name: 'Lerato Late', kind: 'offer_follow_up' },
      { id: A_OWN, cand: K.offer, at: '2026-11-22T10:00:00.000Z', rule: 'RULE-OFFER-001', name: 'Amahle Zulu', kind: 'offer_follow_up' },
      { id: B_OFFER, cand: K.offerB, at: '2026-11-22T11:00:00.000Z', rule: 'RULE-OFFER-001', name: 'Bheki Boffer', kind: 'offer_follow_up', company: B },
    ]);
    // A's candidate's SAGA row carries company B (and values that would show if read): Screening, Saturday.
    t = withSaga(t, K.late, { tenant_id: B, currentStage: 'SCREENING', expiryDate: '2026-12-12' });
    t = withSaga(t, K.offer, { expiryDate: EXPIRY_THU });
    t = withSaga(t, K.offerB, { expiryDate: '2026-12-12' });
    expect(sagaOf(t, K.late)?.['tenant_id'], 'precondition: the SAGA row names company B').toBe(B);
    expect(sagaOf(t, K.offerB)?.['tenant_id'], 'precondition: B\'s candidate belongs to B').toBe(B);

    for (const [what, extra] of [['plainly', {}], ['naming B in headers and query', forged(B)]] as const) {
      const a = list(W.recU, t, extra as any);
      ok(a, `A's Recruiter ${what}`);
      expect.soft(ids(a).sort(), `A's Recruiter ${what}: A's three drafts only`).toEqual([A_SLA, A_OFFER, A_OWN].sort());
      noTitle(a, A_SLA, `A ${what}: SLA draft whose SAGA row is B's`);
      noTitle(a, A_OFFER, `A ${what}: offer draft whose SAGA row is B's`);
      hasTitle(a, A_OWN, 'Offer expires Thursday', `A ${what}: A's own offer draft`);
      expect.soft(JSON.stringify(bodyOf(a)), `A ${what}: nothing of B's rows (Screening, Saturday, Bheki) in the answer`).not.toMatch(/Screening|Saturday|Bheki/);
      const named = a.calls.filter((c: any) => c.service === 'dynamodb' && JSON.stringify(c.input ?? {}).includes(B));
      expect.soft(named.map(callLine), `A ${what}: no AWS call carries company B's id`).toEqual([]);
    }
    for (const [what, extra] of [['plainly', {}], ['naming A in headers and query', forged(A)]] as const) {
      const b = list(C.recruiterB, t, extra as any);
      ok(b, `B's Recruiter ${what}`);
      expect.soft(ids(b), `B's Recruiter ${what}: B's own draft only`).toEqual([B_OFFER]);
      hasTitle(b, B_OFFER, 'Offer expires Saturday', `B ${what}: B's own draft has its title`);
      expect.soft(JSON.stringify(bodyOf(b)), `B ${what}: nothing of A's drafts`).not.toMatch(/Lerato|Amahle|Thursday/);
    }
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 Only the list changes: PATCH, dismiss and send answer as develop does; the list is develop\'s plus titles; no write on GET; AWS calls are develop\'s plus at most one SAGA GetItem per candidate', async ({}, testInfo) => {
    once(testInfo.project.name);
    const recorded = JSON.parse(readFileSync(join(__dirname, 'support', 'nh-343', 'develop-0895ae3.json'), 'utf8')) as Recorded;
    const s = runScenario();
    const now = recordOf(s, 'this build');
    expect.soft(now.patch, 'PATCH answers as develop does (status and body)').toEqual(recorded.patch);
    expect.soft(now.dismiss, 'dismiss answers as develop does').toEqual(recorded.dismiss);
    expect.soft(now.send, 'send answers as develop does').toEqual(recorded.send);
    expect.soft(titleOf(s.patch as Run, D.quiet), 'no title key on the PATCH answer').toEqual([false, undefined]);
    for (const [what, r] of [['PATCH', s.patch], ['dismiss', s.dismiss], ['send', s.send]] as const) {
      expect.soft(Object.prototype.hasOwnProperty.call(bodyOf(r) ?? {}, 'title'), `${what} answer has no title`).toBe(false);
    }
    expect.soft(now.list.status, 'the list answers 200').toBe(recorded.list.status);
    expect.soft(now.list.drafts, 'the list, with title taken out, is develop\'s in content and order').toEqual(recorded.list.drafts);
    expect.soft(now.listB, 'B\'s list, with title taken out, is develop\'s').toEqual(recorded.listB);
    // The only difference is the title: exactly these drafts carry one, with these words.
    const got = Object.fromEntries(listed(s.list).filter((d) => Object.prototype.hasOwnProperty.call(d, 'title')).map((d) => [d.id, d.title]));
    expect.soft(got, 'exactly the drafts that should carry a title do').toEqual(SCENARIO_TITLES);
    // No write on GET: the tables are byte-equal before and after.
    expect.soft(JSON.stringify(s.list.tables) === JSON.stringify(s.t), 'the GET changes no table').toBe(true);
    expect.soft(JSON.stringify(s.listB.tables) === JSON.stringify(s.t), 'B\'s GET changes no table').toBe(true);
    // AWS calls: develop's, in order, plus SAGA GetItems on the state table only.
    expect.soft(now.list.calls, 'every call but the SAGA GetItems is a call develop makes, in the same order').toEqual(recorded.list.calls);
    const gets = sagaGets(s.list);
    expect.soft(gets.length === new Set(gets).size, `at most one SAGA GetItem per candidate (got ${JSON.stringify(gets)})`).toBe(true);
    expect.soft(gets.filter((c) => !SCENARIO_NEEDS_SAGA.includes(c)), 'only candidates whose title needs {day} or {stage}').toEqual([]);
    expect.soft(sagaTouches(s.list).filter((c: any) => !isSagaGet(c)).map(callLine), 'no other kind of SAGA read').toEqual([]);
    expect.soft(s.list.calls.filter((c: any) => !['dynamodb', 'log'].includes(c.service)).map(callLine), 'no queue, Lambda, model or web call on GET').toEqual([]);
    // No new grant for the drafts Lambda (D-T-343.5).
    const DEVELOP_ACTIONS = ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:Query', 'dynamodb:UpdateItem', 'kms:Decrypt', 'kms:DescribeKey', 'kms:GenerateDataKey', 'lambda:InvokeFunction', 'logs:CreateLogStream', 'logs:PutLogEvents', 'sqs:SendMessage', 'xray:PutTelemetryRecords', 'xray:PutTraceSegments'];
    const tf = read('talent-flow-infra', 'talent-flow-manage-drafts.tf');
    const actions = [...new Set([...tf.matchAll(/"([a-z0-9-]+:[A-Za-z*]+)"/g)].map((m) => m[1]!))];
    expect.soft(actions.filter((x) => !DEVELOP_ACTIONS.includes(x)), 'talent-flow-manage-drafts.tf grants no action beyond develop\'s').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 A failed SAGA read: 200, every draft listed, that candidate\'s drafts lose only their title, one log line with the error name and nothing about the person', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = scenarioWorld();
    const r = failSaga(W.recU, t, K.offer);
    ok(r, 'the list with one SAGA read failing');
    expect.soft(r.calls.some((c: any) => isSagaGet(c) && JSON.stringify(c.input).includes(K.offer)), 'the read of that SAGA row was tried (and failed)').toBe(true);
    expect.soft(ids(r), 'every open draft of A is listed, in order').toEqual([D.offer, D.quiet, D.sla, D.feedback, D.noRule, D.strong, D.offer2]);
    noTitle(r, D.offer, 'the offer draft of the failed candidate');
    noTitle(r, D.offer2, 'the second draft of the failed candidate');
    for (const id of [D.quiet, D.sla, D.strong]) hasTitle(r, id, SCENARIO_TITLES[id]!, `draft ${id} keeps its title`);
    noTitle(r, D.feedback, 'the feedback draft (no title anyway)');
    const logs = logLines(r);
    expect.soft(logs.filter((l) => l.includes(FAIL_NAME)).length, `exactly one log line names the error (got ${JSON.stringify(logs)})`).toBe(1);
    const leaks = [FAIL_MESSAGE, 'Amahle', 'Zulu', 'amahle.zulu', K.offer, 'drf_', 'Lerato', 'Ivy'];
    expect.soft(logs.filter((l) => leaks.some((x) => l.includes(x))), 'no log line holds the error message, a name, an address, a candidate id or a draft id').toEqual([]);
    expect.soft(JSON.stringify(bodyOf(r)), 'the answer does not show the error').not.toMatch(/zz-nh343|ProvisionedThroughput/);
    // Without the failure the same world gives both titles back (so "no title" above is the failure, not the world).
    const fine = list(W.recU, t);
    hasTitle(fine, D.offer, SCENARIO_TITLES[D.offer]!, 'same world, no failure');
    expect.soft(logLines(fine).filter((l) => l.includes(FAIL_NAME)), 'and logs no error').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 OpenAPI: the drafts item lists title as an optional string, the same 8 fields stay required, the routes check passes, openapi.d.ts has title?: string', async ({}, testInfo) => {
    once(testInfo.project.name);
    const doc = readDoc();
    const schema = answerSchema(doc, 'GET /v1/drafts', 200);
    const item = schema?.properties?.drafts?.items ?? {};
    expect.soft(item?.properties?.title?.type, 'items.properties.title is a string').toBe('string');
    expect.soft([...(item?.required ?? [])].sort(), 'required is the same 8 fields').toEqual(['body', 'candidateId', 'candidateName', 'createdAt', 'id', 'kind', 'status', 'toEmail']);
    expect.soft(item?.additionalProperties, 'the item still refuses other fields').toBe(false);
    const check = checker(doc);
    const base = { id: 'd1', candidateId: 'c1', candidateName: 'Amahle Zulu', toEmail: 'a@b.test', kind: 'offer_follow_up', body: 'Hi', status: 'DRAFT', createdAt: '2026-11-22T08:00:00.000Z' };
    expect.soft(check.check(schema, { drafts: [{ ...base, title: 'Offer expires Thursday' }, base] }), 'an answer with and without title passes the schema').toEqual([]);
    expect.soft(check.check(schema, { drafts: [{ ...base, title: 5 }] }).length > 0, 'a title that is not text fails the schema').toBe(true);
    // The real answer of the AC-5 world passes it.
    const s = runScenario();
    expect.soft(check.check(schema, bodyOf(s.list)), 'the real list answer passes api/openapi.yaml').toEqual([]);
    const rm = spawnSync(process.execPath, [join(REPO, 'scripts', 'ci', 'routes-match-openapi.mjs')], { cwd: REPO, encoding: 'utf8', timeout: 60_000 });
    expect.soft(rm.status, `routes-match-openapi.mjs exits 0 (${(rm.stdout + rm.stderr).slice(-300)})`).toBe(0);
    const types = read('pepla-web', 'src', 'app', 'core', 'api', 'openapi.d.ts');
    const at = types.indexOf('GET_v1_drafts: {');
    const block = at < 0 ? '' : types.slice(at, types.indexOf('\n    };', at));
    expect.soft(at >= 0, 'openapi.d.ts has GET_v1_drafts').toBe(true);
    expect.soft(/\btitle\?:\s*string;/.test(block), 'the drafts item in openapi.d.ts has title?: string (npm run api:types)').toBe(true);
  });

  // ---------------------------------------------------------------- AC-8

  test('AC-8 No model: manageDrafts and the two shared files it reads name no model client, and no run here calls a model or web host', async ({}, testInfo) => {
    once(testInfo.project.name);
    const MODEL = /bedrock|anthropic|openai|invokemodel|converse(stream)?command|textract|comprehend|sagemaker|rekognition|nalekoai|talentflowaichat/i;
    for (const f of [['lambda', 'manageDrafts', 'index.mjs'], ['lambda', 'shared', 'flag-titles.mjs'], ['lambda', 'shared', 'recruitment-stages.mjs']]) {
      expect.soft(read(...f).match(MODEL) ?? [], `${f.join('/')} names no model client`).toEqual([]);
    }
    expect.soft(MANAGE_DRAFTS.endsWith(join('manageDrafts', 'index.mjs')), 'the file read is the handler').toBe(true);
    const s = runScenario();
    const t = withSaga(withDrafts(world(), [{ id: 'drf_nh343ac8sla000000000000001', cand: K.iv, at: '2026-11-22T08:00:00.000Z', rule: 'RULE-SLA-001', name: 'Ivy Interview' }]), K.iv, {});
    const runs: [string, Run][] = [['list', s.list], ['B list', s.listB], ['PATCH', s.patch], ['dismiss', s.dismiss], ['send', s.send], ['list with an SLA draft', list(W.recU, t)], ['failed read', failSaga(W.recU, scenarioWorld(), K.iv)]];
    for (const [what, r] of runs) {
      expect.soft(r.calls.filter((c: any) => /bedrock|textract|comprehend|http|lambda/i.test(String(c.service))).map(callLine), `${what}: no model, web or Lambda call`).toEqual([]);
    }
    expect.soft(TABLE.state, 'the state table name').toBe('talent-flow-state');
  });
});
