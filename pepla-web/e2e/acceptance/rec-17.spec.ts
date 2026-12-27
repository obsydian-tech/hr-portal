import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO } from './support/rec-14/lambda-harness';
import { readDoc } from './support/rec-14/schema';
import { policyLines } from './support/rec-02/iam';
import { ask } from './support/rec-04/world';
import { draftEmailsOn } from './support/nh-344/switch'; // child lock rec-17.4 (NH-344)
import { terraformRoutes } from './support/ten-04/tf';
import { W } from './support/rec-09/world';
import { ROUTE as IV, guestVote, linkRow, move, token, voteBody, vote as ivVote, act as ivAct } from './support/int-01/world';
import { C as C06, K as K05, R as OR, accept, act as offerAct, at as at06, bodyOf as bodyOf06, sagaOf as sagaOf06, sentOffer, statusOf as statusOf06, world as world06 } from './support/rec-06/world';
import { withNewVersion } from './support/rec-15c/world';
import { A as PACK_A, packTables } from './support/rec-12/world';
import {
  A, B, C, P, av, DAY, GO_LIVE, GO_LIVE_ENV, H, K, NOW, QUIET, R, REC_U, RETIRED_IDS, STRONG, SUB, TABLE, TITLE, X, DRAFT,
  bodyOf, checkIns, describe as say, draftIdOf, drafts, evaluate, firings, handlerOfRoute, heardOf, later, logsOf, markerRows, monitor, notifRows, pass, plain, pool, queued, record, replied, REPLIED, rowsOf, route, sagaOf,
  statusOf, tileIds, tileOf, tiles, told, whoOf, withRows, withSaga, withSetting, world, interviewRow, invoke,
  type Run, type Tables,
} from './support/rec-17/world';

/**
 * REC-17 (NH-307) Last heard from: a date per candidate, and the two gone-quiet flags. Amber. Spec: /mnt/project-files/onboarding-cards/specs/NH-307.md
 * (spec check rounds 1 and 2 passed 28 Nov). Notes and the pinned choices: cards/rec-17.md. REC-09 (NH-243) is merged.
 *
 * Lambda tests: the real createCandidate, manageOffers, scheduleInterview, submitVote, submitVoteByToken, the replied route's Lambda (the one
 * Terraform names for POST /v1/candidates/{id}/replied), getCandidate, evaluateIntelligenceRules, getIntelligenceTiles, monitorTalentFlowSLAs,
 * manageTalentFlowConfig and manageDrafts run in a fresh Node process each call against REC-14's fake AWS (unchanged: this card adds no fake
 * code) over REC-09's world (companies A and B with the real Standard pack) plus this card's candidates (support/rec-17/world.ts), at REC-15's
 * fixed clock (2026-11-23 12:00 UTC unless a test moves it). Offers run in REC-06's world (its own fake: it holds the signed copy and the
 * employee table). Nothing calls AWS or any AI. Nothing here has a screen width: each test runs once, at 1280. AC-14's dev part runs on
 * pepla-dev only, at both widths.
 *
 * Pinned by the test writer where the spec leaves a choice (each is in cards/rec-17.md):
 *  - D-T-17.1  Stored: the candidate row holds `last_heard_from_at` (ISO time, UTC) and `last_heard_from_source`. The record answer carries
 *              `last_heard_from: { at, source }` for a row with no field too (the later of createdAt and LAST_HEARD_COUNTS_FROM, as an ISO time:
 *              the go-live day is its midnight UTC, source APPLIED).
 *  - D-T-17.2  A "pass" of flags at a time = the hourly job at that time, then the rule engine on every candidate row the job changed (what the
 *              stream does on AWS) and on the rows a test names as changed. A candidate that only got older, with no row change, is flagged only if
 *              the hourly job (or the engine) makes it happen. The job's way (touching the row or writing the flag itself) is the builder's.
 *  - D-T-17.3  The two rules' limits are rule conditions whose value is { setting: 'SLA_THRESHOLDS.quietAfterDays' } and
 *              { setting: 'SLA_THRESHOLDS.strongScoreAtLeast' } (rule 8). The draft marker is the state-table row PK CANDIDATE#<id>, SK
 *              DRAFTMARK#candidate_check_in with tenant_id (a conditional write), made with the draft and marked cleared (a `cleared_at` field,
 *              no delete: no new IAM grant) when the draft is sent or dismissed; a cleared marker does not count as a marker.
 *  - D-T-17.4  An answer of the replied route is 200 { last_heard_from: { at, source } }; the settings save refuses with
 *              { error: 'Bad request', code: 'INVALID_SETTING', field: '<name>' } (rule 7: the field name is in the answer).
 *  - D-T-17.5  The write that moves the date is one DynamoDB UpdateItem on the candidate's row (rule 2), so a test can make exactly that call fail
 *              (the nth UpdateItem of the run) and see the real action stay done with the line `Last heard from not saved`.
 *  - D-T-17.6  The event row's and the tile's `signals_seen` hold DAYS_SINCE_HEARD_FROM and LAST_HEARD_FROM_SOURCE (and FINAL_SCORE for the strong
 *              rule), whatever else the rule's conditions add; every entry is an id, a code or a number.
 *  - D-T-17.7  The "note" of AC-2 has no route of its own in the new app: a draft sent, a stage move, a score, a cancel, a did-not-happen and a
 *              reschedule are tested; PATCH /v1/candidates/{id} is not.
 *  - D-T-17.8  The record read (GET /v1/candidates/{id}) and the three other Lambdas read LAST_HEARD_COUNTS_FROM, so Terraform sets the variable on
 *              getCandidate, evaluateIntelligenceRules, getIntelligenceTiles and monitorTalentFlowSLAs (spec rule 1 names the flag readers; the
 *              record answer needs it too: a gap in the spec, listed in cards/rec-17.md).
 *
 * REC-17.1 (NH-325, child lock rec-17.1, spec onboarding-cards/specs/NH-325.md): AC-10's race line now plants the marker in a fresh world and
 * runs 10 minutes after it; added lines for a stuck marker (exactly 15 minutes: kept; 16 minutes: replaced, one draft) and a failed clear after
 * a send. AC-11 adds text checks on each Lambda's own retired filter and on the two lists of retired ids.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const FORBIDDEN = { error: 'Forbidden' };
const NOT_FOUND = { error: 'Not found' };
const forged = (c: string) => ({
  headers: { 'x-tenant-id': c, 'X-Tenant-Id': c, 'x-company-id': c, 'tenant-id': c, tenant_id: c },
  query: { tenant_id: c, tenantId: c, company_id: c, companyId: c },
});
const FORGED_A = forged(A);
const FORGED_B = forged(B);
const sorted = (...s: string[]) => [...s].sort();
const RECRUITERS_A = sorted(SUB.recA, REC_U, X.rec2);
const MODEL = /bedrock|anthropic|openai|invokemodel|converse(stream)?command|textract|comprehend|sagemaker|rekognition|nalekoai|talentflowaichat/i;
/** The signals a flag saw, as { signal: value }. */
const seen = (x: { signals_seen?: { signal: string; value: unknown }[] } | undefined) => Object.fromEntries((x?.signals_seen ?? []).map((s) => [s.signal, s.value]));
const setSla = (t: Tables, change: Record<string, unknown>, company = A) => withSetting(t, company, 'SLA_THRESHOLDS', (d: any) => ({ ...d, ...change }));
const configRows = (t: Tables) => JSON.stringify(rowsOf(t, TABLE.config));
const sagaRows = (t: Tables) => JSON.stringify(rowsOf(t, TABLE.state).filter((r) => r['SK'] === 'SAGA'));
/** A pool with no Recruiter and no manager, so no flag has anyone to go to. */
const nobody = () => pool().filter((u) => !u.groups.includes('perm-recruitment') && !u.groups.includes('manager'));
/** Company A without the two quiet rules in its active rule set (an existing company: its locked version never held them). */
const oldCompany = (t: Tables, edit: (r: any) => any = (r) => r) => withNewVersion(t, A, 'INTELLIGENCE_RULES', (d: any) => ({ ...d, rules: d.rules.filter((r: any) => ![QUIET, STRONG].includes(r.id)).map(edit) })).t;
const activeData = (t: Tables, company: string, type: string) => rowsOf(t, TABLE.config).find((r) => r['PK'] === `TENANT#${company}` && r['SK'] === `CONFIG#${type}#v${Math.max(...rowsOf(t, TABLE.config).filter((x) => x['PK'] === `TENANT#${company}` && String(x['SK']).startsWith(`CONFIG#${type}#`)).map((x) => Number(x['version'])))}`)?.['data'] as any;
const quietTiles = (t: Tables, id: string, o: { now?: string; env?: Record<string, string | undefined> } = {}) => tileIds(t, id, o).filter((x) => x === QUIET || x === STRONG);
const text = (...p: string[]) => (existsSync(join(REPO, ...p)) ? readFileSync(join(REPO, ...p), 'utf8') : '');
const ONE = (s: string) => s.replace(/\s+/g, ' ');
const logLines = (...runs: ({ calls: any[] } | undefined)[]) => runs.flatMap((r) => (r ? logsOf(r) : []));
/** The nth UpdateItem of a run that writes the date, so a test can make just that call fail. */
const dateWriteN = (r: { calls: any[] }) => 1 + r.calls.filter((c: any) => c.service === 'dynamodb' && c.op === 'UpdateItem').findIndex((c: any) => JSON.stringify(c.input).includes('last_heard_from_at'));
const failing = (n: number) => ({ service: 'dynamodb', ops: ['UpdateItem'], message: 'zz-rec17-write-failed', name: 'ProvisionedThroughputExceededException', nth: n });
/** REC-17.1 (NH-325): a time `minutes` minutes before `iso` (a negative number is after it). `later` has no minutes. */
const minutesBefore = (iso: string, minutes: number) => new Date(Date.parse(iso) - minutes * 60_000).toISOString();
/** REC-17.1: a check-in draft marker of company A's candidate, not cleared, made at `createdAt`, with no draft behind it. */
const plantedMarker = (id: string, createdAt: string) => av({ PK: `CANDIDATE#${id}`, SK: 'DRAFTMARK#candidate_check_in', tenant_id: A, created_at: createdAt });
/** REC-17.1: a world with no flag rows, so the flags' cooldown does not stop a run before the draft step. */
const withoutFlags = (t: Tables): Tables => ({ ...t, [TABLE.notifications]: [] });
/** REC-17.1: the nth UpdateItem of a run that clears the draft marker (the way dateWriteN finds the date write), so a test can make just that call fail. */
const markerClearN = (r: { calls: any[] }) => 1 + r.calls.filter((c: any) => c.service === 'dynamodb' && c.op === 'UpdateItem').findIndex((c: any) => JSON.stringify(c.input).includes('DRAFTMARK#'));
/** The Lambda files that carry this card's code (the replied route's Lambda is the one Terraform names). */
const CARD_FILES = () => {
  const h = handlerOfRoute(REPLIED);
  return [
    ['lambda', 'shared', 'last-heard.mjs'], ['lambda', 'shared', 'standard-rules.mjs'], ['lambda', 'shared', 'flag-titles.mjs'], ['lambda', 'shared', 'intelligence-rules.mjs'],
    ['lambda', 'evaluateIntelligenceRules', 'index.js'], ['lambda', 'getIntelligenceTiles', 'index.js'], ['lambda', 'monitorTalentFlowSLAs', 'index.js'],
    ...(h ? [['lambda', h, 'index.js'], ['lambda', h, 'index.mjs']] : []),
  ];
};

test.describe('REC-17 last heard from and the gone-quiet flags', () => {
  // ---------------------------------------------------------------- AC-1

  test('AC-1 The field: a new candidate starts at its application time with source APPLIED; an old row without the field reads as the later of createdAt and the go-live day; no read writes it', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t0 = world();
    const body = { first_name: 'Nadia', last_name: 'Newcomer', email: 'nadia.newcomer@candidate.test', role_id: R.fleet };
    const made = route('createCandidate', 'POST /v1/candidates', W.recU, { body, headers: { 'Idempotency-Key': 'rec17-new-1' } }, t0);
    expect(made.error, say(made)).toBeUndefined();
    expect(statusOf(made), say(made)).toBe(201);
    const fresh = sagaOf(made.tables, bodyOf(made).candidateId as string);
    expect.soft([fresh['last_heard_from_at'], fresh['last_heard_from_source'], fresh['createdAt']], 'the new row starts at its createdAt (the clock) with source APPLIED').toEqual([NOW, 'APPLIED', NOW]);

    const oldIds = [K.oldNoField, K.freshNoField];
    const before = sagaRows(t0);
    const today = '2026-11-23'; // the go-live day is today: nothing old is quiet on the first run
    const env = { LAST_HEARD_COUNTS_FROM: today };
    const first = pass(t0, { also: oldIds, env });
    for (const id of oldIds) {
      expect.soft(told(first.t, QUIET, id).length, `go-live today: ${id} has no flag on the first run`).toBe(0);
      expect.soft(tileIds(first.t, id, { env }).filter((x) => x === QUIET), `and no tile`).toEqual([]);
    }
    expect.soft(firings(first.t).filter((f) => oldIds.includes(f['candidate_id'])), 'and no event row').toEqual([]);
    expect.soft(checkIns(first.t, K.oldNoField).concat(checkIns(first.t, K.freshNoField)), 'and no draft').toEqual([]);
    // Five days on, still silent: the days count from the go-live day, not from the application day.
    const fiveOn = later(5);
    const quiet = pass(first.t, { also: oldIds, now: fiveOn, env });
    for (const id of oldIds) expect.soft(told(quiet.t, QUIET, id).length > 0, `go-live today, five days on: ${id} is quiet`).toBe(true);
    const why = tileOf(quiet.t, QUIET, K.freshNoField, { now: fiveOn, env })?.why;
    expect.soft([seen(why)['DAYS_SINCE_HEARD_FROM'], seen(why)['LAST_HEARD_FROM_SOURCE']], 'the days count from the go-live day (5), source APPLIED').toEqual([5, 'APPLIED']);
    // Variable unset: createdAt only.
    const noEnv = { LAST_HEARD_COUNTS_FROM: undefined };
    const unset = pass(t0, { also: oldIds, env: noEnv });
    for (const id of oldIds) expect.soft(told(unset.t, QUIET, id).length > 0, `no go-live day: ${id} reads from createdAt and is quiet`).toBe(true);
    expect.soft(seen(tileOf(unset.t, QUIET, K.oldNoField, { env: noEnv })?.why)['DAYS_SINCE_HEARD_FROM'], 'the 30 day old row reads 30 days').toBe(30);
    // Go-live long ago: a candidate created after it and silent for six days is quiet, counted from its createdAt.
    const early = { LAST_HEARD_COUNTS_FROM: '2026-11-10' };
    const long = pass(t0, { also: oldIds, env: early });
    expect.soft(seen(tileOf(long.t, QUIET, K.freshNoField, { env: early })?.why)['DAYS_SINCE_HEARD_FROM'], 'created 6 days ago, after go-live: 6 days').toBe(6);
    // No read writes the field.
    for (const id of oldIds) for (const w of [first.t, quiet.t, unset.t, long.t]) expect.soft([sagaOf(w, id)['last_heard_from_at'], sagaOf(w, id)['last_heard_from_source']], `no pass, tile or flag wrote the field on ${id}`).toEqual([undefined, undefined]);
    const rec = record(W.recU, K.freshNoField, t0, { env: GO_LIVE_ENV });
    expect.soft([statusOf(rec), bodyOf(rec).last_heard_from], 'the record reads the later of createdAt (6 days ago) and go-live (20 Nov): go-live').toEqual([200, { at: `${GO_LIVE}T00:00:00.000Z`, source: 'APPLIED' }]);
    expect.soft(sagaRows(rec.tables), 'and the record read changed no row').toBe(before);
    expect.soft(bodyOf(record(W.recU, K.freshNoField, t0, { env: noEnv })).last_heard_from, 'with no go-live day the record reads createdAt').toEqual({ at: String(sagaOf(t0, K.freshNoField)['createdAt']), source: 'APPLIED' });
    expect.soft(bodyOf(record(W.recU, K.quiet, t0, { env })).last_heard_from, 'a row with the field is read as stored, whatever the go-live day').toEqual({ at: H(-DAY * 5), source: 'APPLIED' });
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 What moves it: an offer accepted or declined, an interview done by a person or by the last vote; nothing else; never back in time; a failed write leaves the real action done and logs one line', async ({}, testInfo) => {
    once(testInfo.project.name);
    // ---- offers (REC-06's world)
    const w6 = world06();
    const [oDec, oAcc, oWd, oWd2, oExp, oAgain, oOld, oFail] = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => K05.a[i]!);
    const heard6 = (t: Tables, id: string) => { const s = sagaOf06(t, id) as any; return { at: s['last_heard_from_at'], source: s['last_heard_from_source'] }; };
    const sDec = sentOffer(w6, oDec, 0);
    const dec = offerAct(OR.answer, C06.recA, sDec.id, { answer: 'DECLINED' }, sDec.t, { now: at06(20) });
    expect(statusOf06(dec), say(dec as any)).toBe(200);
    expect.soft(heard6(dec.tables, oDec), 'DECLINED moves it, with the offer\'s answered_at and source OFFER_ANSWERED').toEqual({ at: at06(20), source: 'OFFER_ANSWERED' });
    const sAcc = sentOffer(w6, oAcc, 100);
    const acc = accept(C06.recA, sAcc, sAcc.t, 120);
    expect(statusOf06(acc), say(acc as any)).toBe(200);
    expect.soft(heard6(acc.tables, oAcc), 'ACCEPTED moves it the same way').toEqual({ at: at06(120), source: 'OFFER_ANSWERED' });
    const sWd = sentOffer(w6, oWd, 200);
    const wd = offerAct(OR.answer, C06.recA, sWd.id, { answer: 'WITHDRAWN' }, sWd.t, { now: at06(220) });
    expect.soft([statusOf06(wd), heard6(wd.tables, oWd)], 'WITHDRAWN (HR\'s own act) leaves it').toEqual([200, { at: undefined, source: undefined }]);
    const sWd2 = sentOffer(w6, oWd2, 300);
    const wd2 = offerAct(OR.withdraw, C06.recA, sWd2.id, {}, sWd2.t, { now: at06(320) });
    expect.soft([statusOf06(wd2), heard6(wd2.tables, oWd2)], 'the withdraw route leaves it too').toEqual([200, { at: undefined, source: undefined }]);
    const sExp = sentOffer(w6, oExp, 400);
    const exp = monitor(sExp.t, '2026-12-20T00:00:00.000Z');
    expect.soft(JSON.stringify(rowsOf(exp.tables, TABLE.state).filter((r) => r['SK'] === 'OFFER')).includes('EXPIRED'), 'the hourly job expires the offer (the clock writes answered_at)').toBe(true);
    expect.soft(heard6(exp.tables, oExp), 'an expired offer is not the candidate doing anything').toEqual({ at: undefined, source: undefined });
    // A repeat answer (409) writes nothing: put an older date back and see it stay.
    const sAgain = sentOffer(w6, oAgain, 500);
    const first = offerAct(OR.answer, C06.recA, sAgain.id, { answer: 'DECLINED' }, sAgain.t, { now: at06(520) });
    const stale = withSaga(first.tables, oAgain, { last_heard_from_at: at06(-9000), last_heard_from_source: 'APPLIED' });
    const repeat = offerAct(OR.answer, C06.recA, sAgain.id, { answer: 'DECLINED' }, stale, { now: at06(540) });
    expect.soft([statusOf06(repeat), heard6(repeat.tables, oAgain)], 'a repeat answer is 409 and calls nothing: the older date stays').toEqual([409, { at: at06(-9000), source: 'APPLIED' }]);
    // Never back in time.
    const sOld = sentOffer(w6, oOld, 600);
    const later6 = withSaga(sOld.t, oOld, { last_heard_from_at: at06(9000), last_heard_from_source: 'HR_RECORDED' });
    const old = offerAct(OR.answer, C06.recA, sOld.id, { answer: 'DECLINED' }, later6, { now: at06(620) });
    expect.soft([statusOf06(old), heard6(old.tables, oOld)], 'an older time never moves it back').toEqual([200, { at: at06(9000), source: 'HR_RECORDED' }]);
    // A failing date write: the offer answer stays done, one line, no names.
    const sFail = sentOffer(w6, oFail, 700);
    const probe = offerAct(OR.answer, C06.recA, sFail.id, { answer: 'DECLINED' }, sFail.t, { now: at06(720) });
    const n = dateWriteN(probe);
    expect(n, 'the answer writes the date with one UpdateItem on the candidate row').toBeGreaterThan(0);
    const failed = offerAct(OR.answer, C06.recA, sFail.id, { answer: 'DECLINED' }, sFail.t, { now: at06(720), extra: { fail: failing(n) as any } });
    expect.soft([statusOf06(failed), bodyOf06(failed).state, heard6(failed.tables, oFail)], 'the answer is still recorded when the date could not be saved').toEqual([200, 'DECLINED', { at: undefined, source: undefined }]);
    const lines = logsOf(failed as any).filter((l) => /Last heard from not saved/.test(l));
    expect.soft(lines.length, 'one line "Last heard from not saved"').toBe(1);
    expect.soft(lines[0], 'with the source and the company').toMatch(/OFFER_ANSWERED/);
    expect.soft(logsOf(failed as any).join('\n'), 'and no name, address or candidate id').not.toMatch(/@|Khumalo|zz-rec17|CAND-/);

    // ---- interviews (REC-09's world: A and B, a panel, a guest)
    const t = world();
    const done = (id: string, iv: string, tb: Tables = t) => route('scheduleInterview', IV.act, W.recU, { path: { id, interviewId: iv }, body: { action: 'complete', reason: 'FEEDBACK_GIVEN_ANOTHER_WAY' }, headers: { 'Idempotency-Key': `k-${iv}-${Math.random()}` } }, tb);
    const byPerson = done(K.past, 'iv-17-past');
    expect.soft([statusOf(byPerson), heardOf(byPerson.tables, K.past)], 'an interview marked done by a person: its scheduled time (3 hours ago), source INTERVIEW_DONE').toEqual([200, { at: H(-3), source: 'INTERVIEW_DONE' }]);
    // A done interview that is still ahead is refused by the real route (409), so no route can carry a future time: the cap is judged on the helper itself.
    expect.soft(statusOf(done(K.future, 'iv-17-future')), 'an interview still ahead cannot be marked done').toBe(409);
    expect.soft(/Math\.min\(\s*asked\s*,\s*now\s*\)/.test(text('lambda', 'shared', 'last-heard.mjs')), 'the helper caps the date at the clock now (never into the future)').toBe(true);
    const again = done(K.past, 'iv-17-past', withSaga(byPerson.tables, K.past, { last_heard_from_at: H(-DAY * 9), last_heard_from_source: 'APPLIED' }));
    expect.soft([statusOf(again), heardOf(again.tables, K.past)], 'a second "done" is refused (409) and calls nothing: the older date stays').toEqual([409, { at: H(-DAY * 9), source: 'APPLIED' }]);
    // The last vote.
    const solo = withRows(t, [interviewRow({ id: 'iv-17-vote', cand: K.sink, at: H(-5), panel: [P.p1] }), interviewRow({ id: 'iv-17-guest', cand: K.interview, at: H(-5), panel: [], guest: token(17) } as any), linkRow(token(17), K.interview, 'iv-17-guest', H(-5))]);
    const voted = ivVote(W.p1, 'iv-17-vote', voteBody(), solo);
    expect.soft([statusOf(voted), sagaOf(voted.tables, K.sink)['last_heard_from_at'], sagaOf(voted.tables, K.sink)['last_heard_from_source']], 'the last vote completes the interview: its scheduled time, source INTERVIEW_DONE').toEqual([201, H(-5), 'INTERVIEW_DONE']);
    const viaGuest = guestVote(token(17), voteBody(), solo);
    expect.soft([statusOf(viaGuest), heardOf(viaGuest.tables, K.interview)], 'a guest\'s vote that completes it counts too, and writes A\'s candidate').toEqual([200, { at: H(-5), source: 'INTERVIEW_DONE' }]);
    expect.soft(heardOf(viaGuest.tables, K.lateB), 'and no other company\'s').toEqual({ at: H(-DAY * 6), source: 'APPLIED' });
    // A failing date write: the interview stays done, one line.
    const n2 = dateWriteN(byPerson);
    expect(n2, 'marking an interview done writes the date with one UpdateItem on the candidate row').toBeGreaterThan(0);
    const f2 = route('scheduleInterview', IV.act, W.recU, { path: { id: K.past, interviewId: 'iv-17-past' }, body: { action: 'complete', reason: 'FEEDBACK_GIVEN_ANOTHER_WAY' }, headers: { 'Idempotency-Key': 'k-fail' } }, t, { fail: failing(n2) });
    const iv2 = rowsOf(f2.tables, TABLE.state).find((r) => r['SK'] === 'INTERVIEW#iv-17-past');
    expect.soft([statusOf(f2), iv2?.['status'], heardOf(f2.tables, K.past)], 'the interview is still COMPLETED when the date could not be saved').toEqual([200, 'COMPLETED', { at: H(-DAY * 6), source: 'APPLIED' }]);
    expect.soft(logsOf(f2).filter((l) => /Last heard from not saved/.test(l)).length, 'one line').toBe(1);
    expect.soft(logsOf(f2).join('\n'), 'no names, addresses or candidate ids').not.toMatch(/@|Pat|Past|zz-rec17|CAND-/);

    // ---- what does not count: did not happen, cancel, reschedule, a stage move, a draft sent, a score that does not finish the interview
    const none = (what: string, r: Run, id: string) => expect.soft(heardOf(r.tables, id), `${what} leaves it`).toEqual(heardOf(t, id));
    none('did not happen', route('scheduleInterview', IV.act, W.recU, { path: { id: K.past, interviewId: 'iv-17-past' }, body: { action: 'did_not_happen', reason: 'CANDIDATE_NO_SHOW' }, headers: { 'Idempotency-Key': 'k-dnh' } }, t), K.past);
    none('a cancel', route('scheduleInterview', IV.act, W.recU, { path: { id: K.future, interviewId: 'iv-17-future' }, body: { action: 'cancel', reason: 'CANDIDATE_ASKED' }, headers: { 'Idempotency-Key': 'k-cancel' } }, t), K.future);
    none('a reschedule', route('scheduleInterview', IV.act, W.recU, { path: { id: K.future, interviewId: 'iv-17-future' }, body: { action: 'reschedule', length_minutes: 45 }, headers: { 'Idempotency-Key': 'k-resched' } }, t), K.future);
    const moved = move(W.recU, K.quiet, 'SCREENING', t);
    expect.soft([statusOf(moved), sagaOf(moved.tables, K.quiet)['currentStage']], 'the move itself works').toEqual([200, 'SCREENING']);
    none('a stage move', moved, K.quiet);
    const twoPanel = withRows(t, [interviewRow({ id: 'iv-17-two', cand: K.noScore, at: H(-5), panel: [P.p1, P.p2] })]);
    none('a score (the interview is not finished)', ivVote(W.p1, 'iv-17-two', voteBody(), twoPanel), K.noScore);
    const sentDraft = (() => {
      const q = pass(t, { also: [K.quiet] });
      const id = draftIdOf(checkIns(q.t, K.quiet)[0]!);
      return drafts(DRAFT.send, W.recU, { id, headers: { 'Idempotency-Key': 'k-send-17' } }, draftEmailsOn(q.t, A)); // rec-17.4: reminder emails on
    })();
    expect.soft([statusOf(sentDraft), bodyOf(sentDraft).status], 'a draft is sent').toEqual([200, 'SENT']);
    expect.soft(heardOf(sentDraft.tables, K.quiet), 'sending a check-in draft is us contacting them: it does not move the date').toEqual({ at: H(-DAY * 5), source: 'APPLIED' });
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 Candidate replied: a Recruiter or the candidate\'s own hiring manager records it; others are refused before any AWS call; another company and a closed candidate are refused; no company from the request', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    expect(handlerOfRoute(REPLIED), 'Terraform has the route POST /v1/candidates/{id}/replied').toBeTruthy();
    const route0 = terraformRoutes(REPO).find((r) => r.key === REPLIED);
    expect.soft(route0?.guard, 'it is behind the JWT authorizer').toBe('jwt');
    expect.soft(route0?.api, 'on the TalentFlow API').toBe('talentflow');
    const rec = replied(W.recU, K.quiet, t);
    expect(rec.error, say(rec)).toBeUndefined();
    expect.soft([statusOf(rec), bodyOf(rec)], 'a Recruiter of A: 200 with the stored date').toEqual([200, { last_heard_from: { at: NOW, source: 'HR_RECORDED' } }]);
    expect.soft(heardOf(rec.tables, K.quiet), 'the row holds it').toEqual({ at: NOW, source: 'HR_RECORDED' });
    // A second press moves it forward only.
    const t1 = later(0, 2);
    const p2 = replied(W.recU, K.quiet, rec.tables, { now: t1 });
    expect.soft([statusOf(p2), bodyOf(p2).last_heard_from], 'a second press two hours later moves it forward').toEqual([200, { at: t1, source: 'HR_RECORDED' }]);
    const p3 = replied(W.recU, K.quiet, p2.tables, { now: later(0, 1) });
    expect.soft([statusOf(p3), bodyOf(p3).last_heard_from], 'a press with an earlier clock never moves it back: the answer is what is stored').toEqual([200, { at: t1, source: 'HR_RECORDED' }]);
    expect.soft(heardOf(p3.tables, K.quiet).at, 'and the row is unchanged').toBe(t1);
    // The hiring manager of the candidate.
    const hm = replied(C.hmC1, K.quiet, t);
    expect.soft([statusOf(hm), bodyOf(hm).last_heard_from], 'the candidate\'s hiring manager: 200').toEqual([200, { at: NOW, source: 'HR_RECORDED' }]);
    const hmOther = replied(C.hmC1, K.hm2, t);
    expect.soft([statusOf(hmOther), bodyOf(hmOther), JSON.stringify(hmOther.tables) === JSON.stringify(t)], 'the same manager on another manager\'s candidate: 404, nothing changed').toEqual([404, NOT_FOUND, true]);
    // Others: 403 before any AWS call; no sign-in: 401.
    for (const [who, caller] of [['a panel member', C.panelA], ['an employee', C.employee], ['a guest', C.guest], ['an approver', C.approver], ['someone with no groups', C.noGroups]] as const) {
      const r = replied(caller, K.quiet, t);
      expect.soft([statusOf(r), bodyOf(r)], `${who}: 403`).toEqual([403, FORBIDDEN]);
      expect.soft(r.calls.filter((c: any) => c.service === 'dynamodb'), `${who}: refused before any AWS call`).toEqual([]);
    }
    const anon = replied(undefined, K.quiet, t);
    expect.soft(statusOf(anon), 'no sign-in: 401').toBe(401);
    expect.soft(anon.calls.filter((c: any) => c.service === 'dynamodb'), 'and no AWS call').toEqual([]);
    // Another company.
    for (const [what, extra] of [['plainly', {}], ['naming A in headers and query', { headers: FORGED_A.headers, query: FORGED_A.query }], ['naming A in the body', { body: { tenant_id: A, company_id: A } }]] as const) {
      const r = replied(C.recruiterB, K.quiet, t, extra as any);
      expect.soft([statusOf(r), bodyOf(r), JSON.stringify(r.tables) === JSON.stringify(t)], `B's Recruiter on A's candidate ${what}: 404, A's row unchanged`).toEqual([404, NOT_FOUND, true]);
    }
    const ownB = replied(C.recruiterB, K.lateB, t, { headers: FORGED_A.headers, query: FORGED_A.query, body: { tenant_id: A } });
    expect.soft([statusOf(ownB), heardOf(ownB.tables, K.lateB), heardOf(ownB.tables, K.quiet)], 'B\'s Recruiter on B\'s own candidate, naming A everywhere: B\'s row moves, A\'s does not').toEqual([200, { at: NOW, source: 'HR_RECORDED' }, { at: H(-DAY * 5), source: 'APPLIED' }]);
    const ownA = replied(W.recU, K.quiet, t, { headers: FORGED_B.headers, query: FORGED_B.query, body: { tenant_id: B } });
    expect.soft([statusOf(ownA), heardOf(ownA.tables, K.quiet).source, heardOf(ownA.tables, K.lateB)], 'A\'s Recruiter naming B everywhere: A\'s own row moves, B\'s candidate does not').toEqual([200, 'HR_RECORDED', { at: H(-DAY * 6), source: 'APPLIED' }]);
    expect.soft([statusOf(replied(W.recU, K.lateB, t)), statusOf(replied(W.recU, 'CAND-17REC17DOESNOTEXIST0001', t))], 'A\'s Recruiter on B\'s candidate or on one that does not exist: 404 both').toEqual([404, 404]);
    // Closed candidates.
    for (const id of [K.hired, K.notHired]) {
      const r = replied(W.recU, id, t);
      expect.soft([statusOf(r), bodyOf(r), JSON.stringify(r.tables) === JSON.stringify(t)], `a ${id === K.hired ? 'Hired' : 'Not hired'} candidate: 409 CANDIDATE_CLOSED, nothing changed`).toEqual([409, { error: 'Conflict', code: 'CANDIDATE_CLOSED' }, true]);
    }
    // No request key is read: pressing without one works, and the same key twice is not replayed.
    const k1 = replied(W.recU, K.quiet, t, { headers: { 'Idempotency-Key': 'rec17-same' } });
    const k2 = replied(W.recU, K.quiet, k1.tables, { headers: { 'Idempotency-Key': 'rec17-same' }, now: t1 });
    expect.soft([statusOf(k1), statusOf(k2), bodyOf(k2).last_heard_from?.at], 'the route reads no Idempotency-Key: the same key twice still moves it forward').toEqual([200, 200, t1]);
    expect.soft(k1.calls.filter((c: any) => c.service === 'dynamodb' && /idempot/i.test(String(c.table))), 'and it touches no request key table').toEqual([]);
    // Written down.
    const doc = readDoc();
    expect.soft(Object.keys((doc as any).paths ?? {}), 'api/openapi.yaml describes the route').toContain('/v1/candidates/{id}/replied');
    const op = (doc as any).paths?.['/v1/candidates/{id}/replied']?.post;
    expect.soft(Object.keys(op?.responses ?? {}).sort(), 'with its answers (200, 401, 403, 404, 409)').toEqual(expect.arrayContaining(['200', '401', '403', '404', '409']));
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 The record: last_heard_from for the Recruiter and the candidate\'s hiring manager, never for a panel member; the explicit list stays closed; the list answer is unchanged', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    const want = { at: H(-DAY * 5), source: 'APPLIED' };
    const r = record(W.recU, K.quiet, t);
    expect.soft([statusOf(r), bodyOf(r).last_heard_from], 'the Recruiter').toEqual([200, want]);
    expect.soft(Object.keys(bodyOf(r).last_heard_from ?? {}).sort(), 'exactly { at, source }').toEqual(['at', 'source']);
    expect.soft(bodyOf(record(C.hmC1, K.quiet, t)).last_heard_from, 'the candidate\'s hiring manager').toEqual(want);
    expect.soft([statusOf(record(C.hmC1, K.hm2, t))], 'a hiring manager on another manager\'s candidate: 404').toEqual([404]);
    const withIv = withRows(t, [interviewRow({ id: 'iv-17-panel', cand: K.quiet, at: H(24), panel: [P.p1] })]);
    const panel = record(W.p1, K.quiet, withIv);
    expect.soft([statusOf(panel), 'last_heard_from' in (bodyOf(panel) ?? {})], 'a panel member of that candidate\'s interview gets the record without it').toEqual([200, false]);
    const sent = (await_json(r)).slice(0);
    expect.soft(sent.includes('last_heard_from'), 'the answer was read from an explicit list').toBe(true);
    // The candidate list answer is unchanged.
    const list = route('getCandidates', 'GET /v1/candidates', W.recU, {}, t);
    const rows = (bodyOf(list).candidates ?? []) as Record<string, unknown>[];
    expect.soft(rows.length > 0 && rows.every((x) => !('last_heard_from' in x) && !('last_heard_from_at' in x) && !('last_heard_from_source' in x)), 'the list answer carries no last-heard field').toBe(true);
    // Written down: CandidateRecord is closed and names the field.
    const doc = readDoc() as any;
    const cr = doc.components?.schemas?.['CandidateRecord'];
    expect.soft(cr?.additionalProperties, 'CandidateRecord stays closed').toBe(false);
    const lh = cr?.properties?.['last_heard_from'];
    expect.soft(lh, 'CandidateRecord names last_heard_from').toBeTruthy();
    const lhProps = lh?.properties ?? doc.components?.schemas?.[String(lh?.$ref ?? '').split('/').pop() ?? '']?.properties ?? {};
    expect.soft(Object.keys(lhProps).sort(), 'with at and source').toEqual(['at', 'source']);
    expect.soft(cr?.required ?? [], 'a panel member never has it, so it is not required').not.toContain('last_heard_from');
  });
  const await_json = (r: Run) => JSON.stringify(bodyOf(r) ?? {});

  // ---------------------------------------------------------------- AC-5

  test('AC-5 Fresh days: with the clock a day later and no row changed, the tile and the flag decision change; no flag reads a saved number', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    const e = evaluate(t, [K.near]); // the engine saves its snapshot of Nia (4 days) now
    expect.soft(told(e.tables, QUIET, K.near), 'at 4 days: no flag').toEqual([]);
    expect.soft(quietTiles(e.tables, K.near), 'and no tile').toEqual([]);
    const day2 = later(1);
    const tile = tileOf(e.tables, QUIET, K.near, { now: day2 });
    expect.soft(tile?.title, 'a day later, the same saved row: the tile exists, with the approved title').toBe(TITLE.quiet('Nia', 'Near'));
    expect.soft(seen(tile?.why)['DAYS_SINCE_HEARD_FROM'], 'worked out from the clock: 5, not the 4 the snapshot saved').toBe(5);
    // The flag decision: no row changed anywhere, only the clock moved.
    const p0 = pass(t, { now: NOW });
    expect.soft(told(p0.t, QUIET, K.near), 'the hourly pass at 4 days: no flag for Nia').toEqual([]);
    const p1 = pass(t, { now: day2 });
    expect.soft(whoOf(told(p1.t, QUIET, K.near)), 'the hourly pass a day later: the Recruiters and the hiring manager are told').toEqual(sorted(...RECRUITERS_A, SUB.hmA));
    expect.soft(told(p1.t, QUIET, K.near)[0]?.['title'], 'with the approved title').toBe(TITLE.quiet('Nia', 'Near'));
    const sources = ['evaluateIntelligenceRules/index.js', 'getIntelligenceTiles/index.js', 'monitorTalentFlowSLAs/index.js'].map((f) => text('lambda', f));
    for (const [i, s] of sources.entries()) {
      expect.soft(s, `file ${i + 1} reads no saved DAYS_SINCE_HEARD_FROM (snapshot.signals.DAYS_SINCE_HEARD_FROM)`).not.toMatch(/snapshot\w*\.signals\??\.DAYS_SINCE_HEARD_FROM|snapshot\w*\.signals\[['"]DAYS_SINCE_HEARD_FROM/);
    }
    expect.soft(sources.some((s) => /DAYS_SINCE_HEARD_FROM/.test(s)), 'and at least one of them works the number out').toBe(true);
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 Gone quiet: the approved title at the company\'s own days, only in open stages, not with an interview still to come, to the right people, with the why', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    const allow = ['CANDIDATE_STAGE', 'DAYS_SINCE_HEARD_FROM', 'LAST_HEARD_FROM_SOURCE', 'NEXT_INTERVIEW_IN_FUTURE', 'FINAL_SCORE'];
    const p = pass(t, { also: [K.quiet, K.near, K.hired, K.notHired, K.interview, K.offer, K.screening, K.future, K.past, K.cancelled, K.hm2, K.lateB, K.today] });
    const flagged = (id: string) => told(p.t, QUIET, id).length > 0;
    expect.soft(flagged(K.near), '4 days: no flag').toBe(false);
    expect.soft(flagged(K.today), 'heard from today: no flag').toBe(false);
    expect.soft(whoOf(told(p.t, QUIET, K.quiet)), '5 days: A\'s Recruiters and that candidate\'s hiring manager').toEqual(sorted(...RECRUITERS_A, SUB.hmA));
    const n = told(p.t, QUIET, K.quiet);
    expect.soft(new Set(n.map((x) => x['title'])), 'the approved title, name filled').toEqual(new Set([TITLE.quiet('Quin', 'Quiet')]));
    expect.soft([n[0]?.['type'], n[0]?.['candidateId'], n[0]?.['tenant_id'], n[0]?.['read']], 'a flag row for the candidate, A\'s company, unread').toEqual(['FLAG', K.quiet, A, false]);
    for (const id of [K.interview, K.offer, K.screening, K.past, K.cancelled]) expect.soft(flagged(id), `${id}: an open stage (or an interview that is past or cancelled): flagged`).toBe(true);
    for (const id of [K.hired, K.notHired]) expect.soft([flagged(id), quietTiles(p.t, id)], `${id}: Hired and Not hired: no flag, no tile`).toEqual([false, []]);
    expect.soft([flagged(K.future), quietTiles(p.t, K.future)], 'an interview still to come (SCHEDULED, in the future): no flag and no tile').toEqual([false, []]);
    // Recipients of other candidates.
    expect.soft(whoOf(told(p.t, QUIET, K.hm2)), 'a Warehouse candidate: the Recruiters and the Warehouse hiring manager, not the Fleet one').toEqual(sorted(...RECRUITERS_A, SUB.hm2A));
    expect.soft(whoOf(told(p.t, QUIET, K.lateB)), 'company B\'s candidate: B\'s people only').toEqual(sorted(SUB.recB, SUB.hmB));
    expect.soft(notifRows(p.t).filter((x) => x['ruleId'] === QUIET && x['tenant_id'] !== (x['candidateId'] === K.lateB ? B : A)), 'every row carries its own company').toEqual([]);
    // The company's own days.
    const sink3 = withSaga(t, K.sink, { last_heard_from_at: H(-72) });
    expect.soft(told(pass(sink3, { also: [K.sink] }).t, QUIET, K.sink), 'with the default (5): 3 days is no flag').toEqual([]);
    expect.soft(told(pass(setSla(sink3, { quietAfterDays: 3 }), { also: [K.sink] }).t, QUIET, K.sink).length > 0, 'with 3 in the company\'s settings: 3 days fires').toBe(true);
    expect.soft(told(pass(setSla(sink3, { quietAfterDays: 3 }, B), { also: [K.sink] }).t, QUIET, K.sink), 'B\'s setting does not move A\'s limit').toEqual([]);
    // The why: event row and tile.
    const row = firings(p.t).find((f) => f['candidate_id'] === K.quiet && f['rule_id'] === QUIET);
    expect.soft(row?.['tenant_id'], 'the event row is kept under A').toBe(A);
    const sv = seen(row as any);
    expect.soft([sv['DAYS_SINCE_HEARD_FROM'], sv['LAST_HEARD_FROM_SOURCE']], 'it holds the days (a number) and the source (a code)').toEqual([5, 'APPLIED']);
    expect.soft(Object.keys(sv).filter((k) => !allow.includes(k)), 'and nothing outside the signals of the rule').toEqual([]);
    expect.soft(String(JSON.stringify(row)), 'ids and numbers only: no name or address').not.toMatch(/Quin|Quiet|@|candidate\.test/);
    const tile = tileOf(p.t, QUIET, K.quiet);
    expect.soft([seen(tile?.why)['DAYS_SINCE_HEARD_FROM'], seen(tile?.why)['LAST_HEARD_FROM_SOURCE'], tile?.why?.rule_id], 'the tile carries the same why').toEqual([5, 'APPLIED', QUIET]);
    expect.soft(tile?.title, 'and the same title').toBe(TITLE.quiet('Quin', 'Quiet'));
    expect.soft(tileOf(p.t, QUIET, K.hm2, {})?.entityId, 'the Recruiter\'s tiles hold the Warehouse candidate too').toBe(K.hm2);
    expect.soft(tileIds(p.t, K.quiet), 'the hiring manager\'s tiles hold only their own candidates').toContain(QUIET);
    const hmTiles = (bodyOf(tiles(C.hmC1, p.t)).tiles as any[]).filter((x) => x.ruleId === QUIET).map((x) => x.entityId);
    expect.soft(hmTiles.includes(K.quiet) && !hmTiles.includes(K.hm2) && !hmTiles.includes(K.lateB), 'the Fleet hiring manager sees Quin, not the Warehouse candidate and not B\'s').toBe(true);
    expect.soft(quietTiles(tiles(C.recruiterB, p.t) as any, K.quiet), 'B\'s Recruiter sees none of A\'s').toEqual([]);
    expect.soft((bodyOf(tiles(C.recruiterB, p.t)).tiles as any[]).filter((x) => x.entityId !== K.lateB && String(x.entityId).startsWith('CAND-17')), 'B\'s tiles hold no candidate of A').toEqual([]);
    // The days follow the same candidate: a later job with the same quiet candidate does not tell people again inside the cooldown.
    const again = pass(p.t, { now: later(0, 2), also: [K.quiet] });
    expect.soft(told(again.t, QUIET, K.quiet).length, 'two hours later: told once, not again (cooldown)').toBe(n.length);
    // No recipient: no write, one line with ids only.
    const lone = withSaga(world(), K.sink, { last_heard_from_at: H(-DAY * 7) });
    const none = pass(lone, { also: [K.sink], pool: nobody() });
    expect.soft([notifRows(none.t).filter((x) => x['candidateId'] === K.sink), firings(none.t).filter((f) => f['candidate_id'] === K.sink)], 'nobody to tell: no flag row and no event row').toEqual([[], []]);
    const line = logLines(evaluate(lone, [K.sink], { pool: nobody() })).filter((l) => /No recipient/.test(l) && l.includes(QUIET));
    expect.soft(line.length, 'one "No recipient" line for the rule').toBe(1);
    expect.soft(line[0], 'with the company id').toContain(A);
    expect.soft(line.join('\n'), 'and no name, address or candidate id').not.toMatch(/@|Sid|Sink|CAND-17/);
  });
  const logLines = (...runs: (Run | undefined)[]) => runs.flatMap((r) => (r ? logsOf(r) : []));

  // ---------------------------------------------------------------- AC-7

  test('AC-7 Strong candidate going quiet: one flag, one tile, one event row and one draft, from the strong rule only; 3.9, no score and old votes get the plain flag; a later score swaps the tile and sends no second draft', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    const p = pass(t, { also: [K.strong, K.strong39, K.noScore, K.legacy, K.quiet] });
    expect.soft(told(p.t, STRONG, K.strong).map((x) => x['title']).filter((v, i, a) => a.indexOf(v) === i), 'a 4.0: the strong title').toEqual(['Strong candidate going quiet']);
    expect.soft(whoOf(told(p.t, STRONG, K.strong)), 'to the same people').toEqual(sorted(...RECRUITERS_A, SUB.hmA));
    expect.soft([told(p.t, QUIET, K.strong), quietTiles(p.t, K.strong), firings(p.t).filter((f) => f['candidate_id'] === K.strong).map((f) => f['rule_id'])], 'the plain rule makes no notification and no tile; the event row is the strong rule\'s').toEqual([[], [STRONG], [STRONG]]);
    expect.soft(checkIns(p.t, K.strong).length, 'and one draft').toBe(1);
    expect.soft(seen(firings(p.t).find((f) => f['candidate_id'] === K.strong) as any)['FINAL_SCORE'], 'the event row adds FINAL_SCORE').toBe(4.0);
    expect.soft(seen(tileOf(p.t, STRONG, K.strong)?.why)['FINAL_SCORE'], 'and so does the tile').toBe(4.0);
    for (const [what, id] of [['3.9', K.strong39], ['no score', K.noScore], ['old (0 to 10) votes only', K.legacy]] as const) {
      expect.soft([told(p.t, STRONG, id).length, told(p.t, QUIET, id).length > 0, quietTiles(p.t, id)], `${what}: the plain flag only`).toEqual([0, true, [QUIET]]);
    }
    expect.soft(seen(firings(p.t).find((f) => f['candidate_id'] === K.strong39) as any)['FINAL_SCORE'], 'the plain event row has no score').toBeUndefined();
    // The line moves with the company's setting.
    const high = pass(setSla(t, { strongScoreAtLeast: 4.5 }), { also: [K.strong] });
    expect.soft([told(high.t, STRONG, K.strong).length, told(high.t, QUIET, K.strong).length > 0], 'strongScoreAtLeast 4.5: a 4.0 is the plain flag').toEqual([0, true]);
    const exact = pass(setSla(withSaga(t, K.strong, { finalScore: 4.5 }), { strongScoreAtLeast: 4.5 }), { also: [K.strong] });
    expect.soft(told(exact.t, STRONG, K.strong).length > 0, 'a 4.5 with the line at 4.5: strong').toBe(true);
    // The plain flag first, then the score reaches the line.
    const plain1 = pass(t, { also: [K.quiet] });
    const plainCount = told(plain1.t, QUIET, K.quiet).length;
    expect(plainCount, 'the plain flag went out').toBeGreaterThan(0);
    const drafts1 = checkIns(plain1.t, K.quiet).length;
    expect.soft(drafts1, 'with one draft').toBe(1);
    const scored = withSaga(plain1.t, K.quiet, { finalScore: 4.2 });
    const later1 = evaluate(scored, [K.quiet], { now: later(0, 1) });
    expect.soft(whoOf(told(later1.tables, STRONG, K.quiet)), 'the score reaches the line: the strong flag goes out once, to the same people').toEqual(sorted(...RECRUITERS_A, SUB.hmA));
    expect.soft(told(later1.tables, QUIET, K.quiet).length, 'the earlier plain notification stays (nothing is recalled)').toBe(plainCount);
    expect.soft(quietTiles(later1.tables, K.quiet, { now: later(0, 1) }), 'the plain tile stops showing').toEqual([STRONG]);
    expect.soft(checkIns(later1.tables, K.quiet).length, 'and the candidate still has one open check-in draft, not two').toBe(1);
    const again = evaluate(later1.tables, [K.quiet], { now: later(0, 3) });
    expect.soft([told(again.tables, STRONG, K.quiet).length, told(again.tables, QUIET, K.quiet).length], 'inside the strong rule\'s own cooldown: not again, and the plain rule stays silent').toEqual([told(later1.tables, STRONG, K.quiet).length, plainCount]);
  });

  // ---------------------------------------------------------------- AC-8

  test('AC-8 The two settings: defaults 5 and 4.0, ranges on save, per company and per locked version; an existing company gets both flags from the built-in rules without a new version', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    // A new company's Standard pack, run by the real seed (the test world's own limits are custom, so they are not the pack).
    const packed = packTables();
    const packSla = activeData(packed, PACK_A, 'SLA_THRESHOLDS');
    expect.soft([packSla?.quietAfterDays, packSla?.strongScoreAtLeast], `a new company's Standard pack: the defaults 5 and 4.0`).toEqual([5, 4.0]);
    for (const c of [A, B]) {
      const ids = (activeData(t, c, 'INTELLIGENCE_RULES')?.rules ?? []).map((r: any) => r.id);
      expect.soft([ids.includes(QUIET), ids.includes(STRONG)], `company ${c}'s pack holds both rules`).toEqual([true, true]);
    }
    // A company whose version lacks the fields reads the defaults; no new version is written.
    const lacking = withSetting(t, A, 'SLA_THRESHOLDS', (d: any) => { const o = { ...d }; delete o.quietAfterDays; delete o.strongScoreAtLeast; return o; });
    const lp = pass(lacking, { also: [K.quiet, K.near, K.strong] });
    expect.soft([told(lp.t, QUIET, K.quiet).length > 0, told(lp.t, QUIET, K.near).length, told(lp.t, STRONG, K.strong).length > 0], 'without the fields: 5 days and 4.0 apply').toEqual([true, 0, true]);
    expect.soft(configRows(lp.t), 'and no settings row was written').toBe(configRows(lacking));
    // The save route: ranges.
    const current = activeData(t, A, 'SLA_THRESHOLDS');
    // Lock nh-249 (NH-249 rule 1): every save sends the version its company holds.
    const seen = (tables: Tables, company: string, type: string) => Math.max(0, ...rowsOf(tables, TABLE.config).filter((r) => r['PK'] === `TENANT#${company}` && r['configType'] === type && r['isActive'] === true).map((r) => Number(r['version'])));
    const save = (change: Record<string, unknown>, caller: any = C.adminOnly, company = A) => ask('manageTalentFlowConfig', caller, { method: 'PUT', body: { configType: 'SLA_THRESHOLDS', data: { ...activeData(t, company, 'SLA_THRESHOLDS'), ...change }, expected_version: seen(t, company, 'SLA_THRESHOLDS') } }, { tables: t });
    for (const [field, bad] of [['quietAfterDays', 0], ['quietAfterDays', 61], ['quietAfterDays', 2.5], ['quietAfterDays', 'five'], ['strongScoreAtLeast', 0.9], ['strongScoreAtLeast', 5.1], ['strongScoreAtLeast', 4.25], ['strongScoreAtLeast', 'high']] as const) {
      const r = save({ [field]: bad });
      expect.soft([statusOf(r), bodyOf(r)], `${field} = ${JSON.stringify(bad)} is refused, naming the field`).toEqual([400, { error: 'Bad request', code: 'INVALID_SETTING', field }]);
      expect.soft(configRows(r.tables), `and nothing is saved`).toBe(configRows(t));
    }
    for (const [field, good] of [['quietAfterDays', 1], ['quietAfterDays', 60], ['strongScoreAtLeast', 1.0], ['strongScoreAtLeast', 5.0], ['strongScoreAtLeast', 4.5]] as const) expect.soft(statusOf(save({ [field]: good })), `${field} = ${good} is accepted`).toBe(200);
    expect.soft(statusOf(save({ quietAfterDays: 3 }, C.recruiter)), 'a Recruiter who is not an Admin cannot save').toBe(403);
    const bSave = ask('manageTalentFlowConfig', C.adminB, { method: 'PUT', body: { configType: 'SLA_THRESHOLDS', data: { ...activeData(t, B, 'SLA_THRESHOLDS'), quietAfterDays: 1 }, expected_version: seen(t, B, 'SLA_THRESHOLDS') /* lock nh-249 */ }, headers: FORGED_A.headers, query: FORGED_A.query }, { tables: t });
    expect.soft(statusOf(bSave), 'B\'s Admin saves for B').toBe(200);
    expect.soft(activeData(bSave.tables, A, 'SLA_THRESHOLDS')?.quietAfterDays, 'A\'s setting is not touched').toBe(current?.quietAfterDays);
    const bp = pass(bSave.tables, { also: [K.near, K.lateB, K.sink] });
    expect.soft([told(bp.t, QUIET, K.near).length, told(bp.t, QUIET, K.lateB).length > 0], 'B\'s 1 day does not move A\'s limit (4 days is still no flag for A)').toEqual([0, true]);
    // A candidate is judged by the version it is locked to.
    const v2 = withNewVersion(t, A, 'SLA_THRESHOLDS', (d: any) => ({ ...d, quietAfterDays: 3 })).t;
    const sinkLocked = withSaga(withSaga(v2, K.sink, { last_heard_from_at: H(-72) }), K.sink, { settingVersions: { SLA_THRESHOLDS: 1 } });
    const sinkOpen = withSaga(v2, K.sink, { last_heard_from_at: H(-72) });
    expect.soft([told(pass(sinkLocked, { also: [K.sink] }).t, QUIET, K.sink).length, told(pass(sinkOpen, { also: [K.sink] }).t, QUIET, K.sink).length > 0], 'locked to version 1 (5 days): no flag at 3 days; unlocked reads version 2 (3 days): flag').toEqual([0, true]);
    // An existing company: its locked rules never held the two rules.
    const old = oldCompany(t);
    const op = pass(old, { also: [K.quiet, K.strong] });
    expect.soft([told(op.t, QUIET, K.quiet).length > 0, told(op.t, STRONG, K.strong).length > 0, told(op.t, QUIET, K.strong).length], 'the built-in copies give both flags').toEqual([true, true, 0]);
    expect.soft(configRows(op.t), 'no new version is written for it').toBe(configRows(old));
    expect.soft(sagaRows(op.t).includes('settingVersions'), 'and no candidate is locked by the pass').toBe(sagaRows(old).includes('settingVersions'));
    expect.soft(quietTiles(op.t, K.quiet), 'the tile comes from the built-in copy too').toEqual([QUIET]);
    // A locked version that holds them uses its own copy.
    const own = withNewVersion(t, A, 'INTELLIGENCE_RULES', (d: any) => ({ ...d, rules: d.rules.map((r: any) => (r.id === QUIET ? { ...r, severity: 'LOW', action: { ...r.action, cooldown: 6 } } : r)) })).t;
    const ownPass = pass(own, { also: [K.quiet] });
    expect.soft(new Set(told(ownPass.t, QUIET, K.quiet).map((x) => x['severity'])), 'a locked version that holds the rule uses its own copy (LOW)').toEqual(new Set(['LOW']));
    // The built-in copy reads its limits from the settings, not from numbers in the rule.
    const std = text('lambda', 'shared', 'standard-rules.mjs');
    expect.soft([/RULE-QUIET-001/.test(std), /RULE-QUIETSTRONG-001/.test(std), /ADDED_RULES/.test(std), /RETIRED_RULE_IDS/.test(std)], 'lambda/shared/standard-rules.mjs holds ADDED_RULES and RETIRED_RULE_IDS').toEqual([true, true, true, true]);
    const packRule = (activeData(t, A, 'INTELLIGENCE_RULES')?.rules ?? []).find((r: any) => r.id === STRONG);
    expect.soft(JSON.stringify(packRule?.conditions ?? []), 'the strong rule\'s limits are settings, not numbers').toContain('SLA_THRESHOLDS.strongScoreAtLeast');
    expect.soft(JSON.stringify(packRule?.supersedes ?? []), 'and it supersedes the plain rule').toBe(JSON.stringify([QUIET]));
    // The rules validator accepts the pack as stored (setting limits and supersedes).
    const saveRules = ask('manageTalentFlowConfig', C.adminOnly, { method: 'PUT', body: { configType: 'INTELLIGENCE_RULES', data: { rules: activeData(t, A, 'INTELLIGENCE_RULES').rules }, expected_version: seen(t, A, 'INTELLIGENCE_RULES') /* lock nh-249 */ } }, { tables: t });
    expect.soft(statusOf(saveRules), `the rules save route accepts the pack with setting limits and supersedes (${say(saveRules)})`).toBe(200);
  });

  // ---------------------------------------------------------------- AC-9

  test('AC-9 Contact clears it: a recorded reply or an interview done makes the next read show no flag, and the cooldown stops a repeat before the days pass again', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    const p1 = pass(t, { also: [K.quiet, K.past] });
    expect(told(p1.t, QUIET, K.quiet).length, 'the candidate is flagged').toBeGreaterThan(0);
    expect(quietTiles(p1.t, K.quiet), 'with a tile').toEqual([QUIET]);
    const at1 = later(0, 1);
    const rep = replied(W.recU, K.quiet, p1.t, { now: at1 });
    expect(statusOf(rep), say(rep)).toBe(200);
    expect.soft(quietTiles(rep.tables, K.quiet, { now: at1 }), 'after "replied": no tile').toEqual([]);
    const count = told(rep.tables, QUIET, K.quiet).length;
    const p2 = pass(rep.tables, { now: at1, also: [K.quiet] });
    expect.soft(told(p2.t, QUIET, K.quiet).length, 'and the next pass makes no new flag').toBe(count);
    const p3 = pass(p2.t, { now: later(4, 1) });
    expect.soft([told(p3.t, QUIET, K.quiet).length, quietTiles(p3.t, K.quiet, { now: later(4, 1) })], 'four days after the reply: still nothing').toEqual([count, []]);
    const p4 = pass(p3.t, { now: later(5, 2) });
    expect.soft(told(p4.t, QUIET, K.quiet).length > count, 'five days after the reply it is quiet again and told again (the cooldown has passed)').toBe(true);
    // An interview done by a person.
    const done = route('scheduleInterview', IV.act, W.recU, { path: { id: K.past, interviewId: 'iv-17-past' }, body: { action: 'complete', reason: 'FEEDBACK_GIVEN_ANOTHER_WAY' }, headers: { 'Idempotency-Key': 'k-9' } }, p1.t, { now: NOW });
    expect(statusOf(done), say(done)).toBe(200);
    expect.soft(quietTiles(done.tables, K.past), 'an interview marked done clears the tile').toEqual([]);
    expect.soft(told(pass(done.tables, { now: later(0, 1), also: [K.past] }).t, QUIET, K.past).length, 'and no new flag').toBe(told(p1.t, QUIET, K.past).length);
  });

  // ---------------------------------------------------------------- AC-10

  test('AC-10 The draft: one check-in draft from the template, by either rule; an open offer draft does not block it; one marker; nothing is sent by a rule; after a send or dismiss, another only after the days from that time', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    const p = pass(t, { also: [K.quiet] });
    const d = checkIns(p.t, K.quiet);
    expect(d.length, 'exactly one check-in draft').toBe(1);
    const company = String(plain(rowsOf(t, TABLE.state).length ? (t['naleko-people-dev-tenants'] ?? []).find((r: any) => r['sk']?.['S'] === 'PROFILE' && r['pk']?.['S'] === `TENANT#${A}`)! : {} as any)['name']);
    const email = String(sagaOf(t, K.quiet)['email']);
    expect.soft([d[0]!['status'], d[0]!['kind'], d[0]!['tenant_id'], d[0]!['candidate_id'], d[0]!['to_email']], 'status DRAFT, kind candidate_check_in, A\'s company, the candidate\'s address').toEqual(['DRAFT', 'candidate_check_in', A, K.quiet, email]);
    expect.soft(d[0]!['body'], 'the approved template with the first name, role, company filled').toBe(`Hi Quin, checking in on your application for Fleet controller at ${company}. Is there anything you need from us before the next step?`);
    expect.soft(String(d[0]!['body']), 'no placeholder left').not.toMatch(/[{}]/);
    expect.soft(markerRows(p.t, K.quiet).map((m) => [m['SK'], m['tenant_id']]), 'one marker row, for the template').toEqual([['DRAFTMARK#candidate_check_in', A]]);
    expect.soft([queued(p.e!).length, queued(p.m).filter((x: any) => x?.candidateId === K.quiet || x?.type === 'DRAFT_EMAIL').length, p.m.calls.concat(p.e!.calls).filter((c: any) => c.service === 'postmark').length], 'no email is queued or sent by any rule (the hourly job\'s own interviewer reminders are not about this card)').toEqual([0, 0, 0]);
    // A second firing while open: none. Either rule.
    const twice = pass(p.t, { now: later(1, 2), also: [K.quiet] });
    expect.soft(checkIns(twice.t, K.quiet).length, 'a second firing a day later makes no second open draft').toBe(1);
    // An open offer_follow_up draft does not block the check-in.
    const offerDraft = av({ PK: `CANDIDATE#${K.sink}`, SK: 'DRAFT#drf_offerfollowup0000000000001', GSI1PK: `TENANT#${A}`, GSI1SK: `DRAFT#${NOW}#drf_offerfollowup0000000000001`, draft_id: 'drf_offerfollowup0000000000001', tenant_id: A, candidate_id: K.sink, candidate_name: 'Sid Sink', to_email: 'sid.sink@candidate.test', kind: 'offer_follow_up', rule_id: 'RULE-OFFER-001', body: 'x', status: 'DRAFT', created_at: NOW });
    const withOffer = pass(withRows(t, [offerDraft]), { also: [K.sink] });
    expect.soft(checkIns(withOffer.t, K.sink).length, 'an open offer_follow_up draft does not block the check-in').toBe(1);
    expect.soft(draftIdsOf(withOffer.t, K.sink).length, 'both drafts are open').toBe(2);
    // Two hourly runs at the same moment: the second loses on the marker.
    // REC-17.1 (NH-325, child lock rec-17.1): the marker is planted with no draft behind it in a fresh world (no flag yet, so no cooldown
    // stands in the way and the marker alone decides) and the run comes 10 minutes after it (it was 26 hours, under the 48 hour window).
    const lost = pass(withRows(t, [plantedMarker(K.quiet, minutesBefore(NOW, 10))]), { now: NOW, also: [K.quiet] });
    expect.soft(told(lost.t, QUIET, K.quiet).length > 0, 'the 10 minute run did reach the draft step (the flag went out)').toBe(true);
    expect.soft([checkIns(lost.t, K.quiet).length, markerRows(lost.t, K.quiet).length], 'the marker is there, the draft is not (the other run is writing it): this run makes none').toEqual([0, 1]);
    expect.soft(markerRows(lost.t, K.quiet).map((m) => m['created_at']), 'and the 10 minute old marker is left as it was').toEqual([minutesBefore(NOW, 10)]);
    // REC-17.1: exactly 15 minutes old is not yet stale (strictly older only).
    const edge = pass(withRows(t, [plantedMarker(K.quiet, minutesBefore(NOW, 15))]), { now: NOW, also: [K.quiet] });
    expect.soft([checkIns(edge.t, K.quiet).length, markerRows(edge.t, K.quiet).map((m) => m['created_at'])], 'a marker exactly 15 minutes old is not replaced: no draft, the marker as it was').toEqual([0, [minutesBefore(NOW, 15)]]);
    // REC-17.1: the same marker with no draft, 16 minutes old: it is stuck (a run failed between the marker and the draft), so this run replaces it.
    const stuck = pass(withRows(t, [plantedMarker(K.quiet, minutesBefore(NOW, 16))]), { now: NOW, also: [K.quiet] });
    expect.soft(checkIns(stuck.t, K.quiet).filter((x) => x['status'] === 'DRAFT').length, 'a marker 16 minutes old with no draft behind it: this run makes exactly one check-in draft').toBe(1);
    expect.soft(markerRows(stuck.t, K.quiet).map((m) => [m['SK'], m['tenant_id'], m['created_at']]), 'still exactly one uncleared marker, A\'s, and its created_at is the new run\'s time').toEqual([['DRAFTMARK#candidate_check_in', A, NOW]]);
    // A minute later, with the flags' cooldown taken out of the way (as if another rule fired), only the draft guards stand: no second draft.
    const again = pass(withoutFlags(stuck.t), { now: minutesBefore(NOW, -1), also: [K.quiet] });
    expect.soft(told(again.t, QUIET, K.quiet).length > 0, 'the run a minute later did reach the draft step').toBe(true);
    expect.soft(checkIns(again.t, K.quiet).length, 'a run a minute later makes no second draft').toBe(1);
    expect.soft(markerRows(again.t, K.quiet).length, 'and there is still one marker').toBe(1);
    // After a send: counted from the send time, only while still quiet.
    const id = draftIdOf(d[0]!);
    const sentAt = later(10);
    const sent = drafts(DRAFT.send, W.recU, { id, headers: { 'Idempotency-Key': 'k-send-10' } }, draftEmailsOn(p.t, A), { now: sentAt }); // rec-17.4: reminder emails on
    expect(statusOf(sent), say(sent)).toBe(200);
    expect.soft(markerRows(sent.tables, K.quiet), 'the marker is gone when the draft is sent').toEqual([]);
    expect.soft(heardOf(sent.tables, K.quiet), 'sending did not move the date').toEqual({ at: H(-DAY * 5), source: 'APPLIED' });
    const at0 = pass(sent.tables, { now: sentAt, also: [K.quiet] });
    expect.soft(checkIns(at0.t, K.quiet).filter((x) => x['status'] === 'DRAFT').length, 'a draft left open 10 days and then sent does not make a new one at once').toBe(0);
    const at4 = pass(at0.t, { now: later(14), also: [K.quiet] });
    expect.soft(checkIns(at4.t, K.quiet).filter((x) => x['status'] === 'DRAFT').length, 'four days after the send: none').toBe(0);
    const at5 = pass(at4.t, { now: later(15, 1), also: [K.quiet] });
    expect.soft(checkIns(at5.t, K.quiet).filter((x) => x['status'] === 'DRAFT').length, 'five days after the send, still quiet: one new draft').toBe(1);
    // Replied meanwhile: not quiet, no draft even when the days since the send have passed.
    const rep = replied(W.recU, K.quiet, at0.t, { now: later(13) });
    const at5r = pass(rep.tables, { now: later(15, 1), also: [K.quiet] });
    expect.soft(checkIns(at5r.t, K.quiet).filter((x) => x['status'] === 'DRAFT').length, 'a reply two days before: five days after the send but not quiet: no draft').toBe(0);
    // REC-17.1: the clear after a send fails. The send still answers 200 and the marker stays uncleared; the days since the send still hold it.
    const clearN = markerClearN(sent);
    expect(clearN, 'the send clears the marker with one UpdateItem on DRAFTMARK#candidate_check_in').toBeGreaterThan(0);
    const markerAt = markerRows(p.t, K.quiet).map((m) => m['created_at']);
    const noClear = drafts(DRAFT.send, W.recU, { id, headers: { 'Idempotency-Key': 'k-send-10-noclear' } }, draftEmailsOn(p.t, A), { now: sentAt, fail: failing(clearN) });
    expect(statusOf(noClear), say(noClear)).toBe(200);
    expect.soft(draftIdsOf(noClear.tables, K.quiet).map((r) => r['status']), 'the draft is sent').toEqual(['SENT']);
    expect.soft(markerRows(noClear.tables, K.quiet).map((m) => m['created_at']), 'the clear failed: the marker stays uncleared, as it was').toEqual(markerAt);
    const nc0 = pass(noClear.tables, { now: sentAt, also: [K.quiet] });
    expect.soft(checkIns(nc0.t, K.quiet).filter((x) => x['status'] === 'DRAFT').length, 'failed clear, at the send time: none').toBe(0);
    const nc4 = pass(nc0.t, { now: later(14), also: [K.quiet] });
    expect.soft(told(nc4.t, QUIET, K.quiet).length > told(nc0.t, QUIET, K.quiet).length, 'four days after the send the flag goes out again (so the run reached the draft step)').toBe(true);
    expect.soft(checkIns(nc4.t, K.quiet).filter((x) => x['status'] === 'DRAFT').length, 'failed clear, four days after the send, still quiet: no draft').toBe(0);
    expect.soft(markerRows(nc4.t, K.quiet).map((m) => m['created_at']), 'and the stuck marker is not replaced before the days have passed').toEqual(markerAt);
    const nc5 = pass(nc4.t, { now: later(15, 1), also: [K.quiet] });
    expect.soft(checkIns(nc5.t, K.quiet).filter((x) => x['status'] === 'DRAFT').length, 'failed clear, five days after the send, still quiet: one new draft').toBe(1);
    expect.soft(markerRows(nc5.t, K.quiet).map((m) => m['created_at']), 'its marker is the new run\'s').toEqual([later(15, 1)]);
    // After a dismiss: the same, counted from the dismiss time.
    const disAt = later(3);
    const dis = drafts(DRAFT.dismiss, W.recU, { id }, p.t, { now: disAt });
    expect(statusOf(dis), say(dis)).toBe(200);
    expect.soft(markerRows(dis.tables, K.quiet), 'the marker is gone when the draft is dismissed').toEqual([]);
    const d4 = pass(dis.tables, { now: later(7), also: [K.quiet] });
    expect.soft(checkIns(d4.t, K.quiet).filter((x) => x['status'] === 'DRAFT').length, 'four days after the dismiss: none').toBe(0);
    const d5 = pass(d4.t, { now: later(8, 1), also: [K.quiet] });
    expect.soft(checkIns(d5.t, K.quiet).filter((x) => x['status'] === 'DRAFT').length, 'five days after the dismiss: one').toBe(1);
    // Company B's draft is B's.
    const b = pass(t, { also: [K.lateB] });
    expect.soft(checkIns(b.t, K.lateB).map((x) => x['tenant_id']), 'B\'s quiet candidate: B\'s draft').toEqual([B]);
    expect.soft(bodyOf(drafts(DRAFT.list, C.recruiterB, {}, p.t)).drafts.filter((x: any) => x.candidateId === K.quiet), 'B\'s Recruiter does not see A\'s drafts').toEqual([]);
  });
  const draftIdsOf = (t: Tables, id: string) => rowsOf(t, TABLE.state).filter((r) => r['PK'] === `CANDIDATE#${id}` && String(r['SK']).startsWith('DRAFT#'));

  // ---------------------------------------------------------------- AC-11

  test('AC-11 The pack, the retired ids and no mood: the Standard pack holds the two rules and none that reads a mood; retired ids fire for nobody; mood changes no flag; the old calculator is gone', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    const MOOD = /ENGAGEMENT_SENTIMENT|INTERVIEW_SENTIMENT|lastEngagementReading|ENGAGEMENT_TREND|ENGAGEMENT_SCORE|CANDIDATE_DAYS_SINCE_RESPONSE/;
    for (const c of [A, B]) {
      const rules = activeData(t, c, 'INTELLIGENCE_RULES')?.rules ?? [];
      expect.soft(rules.map((r: any) => r.id).filter((id: string) => [QUIET, STRONG].includes(id)).sort(), `company ${c}'s pack holds both quiet rules`).toEqual([QUIET, STRONG].sort());
      expect.soft(JSON.stringify(rules).match(MOOD) ?? [], `and no rule that reads a mood or a reading`).toEqual([]);
      expect.soft(rules.map((r: any) => r.id).filter((id: string) => RETIRED_IDS.includes(id)), 'and none of the retired ids').toEqual([]);
    }
    // Retired ids in an old locked version fire for nobody.
    const quietish = [{ signal: 'DAYS_SINCE_HEARD_FROM', operator: 'greaterThanOrEqual', value: 1 }];
    const withRetired = withNewVersion(t, A, 'INTELLIGENCE_RULES', () => ({ rules: RETIRED_IDS.map((id) => ({ id, name: id, enabled: true, severity: 'HIGH', targetRoles: ['HR_RECRUITMENT'], conditions: quietish, action: { type: 'DRAFT_CANDIDATE_MESSAGE', template: 'candidate_check_in', cooldown: 24 } })) })).t;
    const gone = pass(withRetired, { also: [K.quiet] });
    expect.soft([notifRows(gone.t).filter((n) => RETIRED_IDS.includes(String(n['ruleId']))), firings(gone.t).filter((f) => RETIRED_IDS.includes(String(f['rule_id']))), checkIns(gone.t, K.quiet).filter((x) => RETIRED_IDS.includes(String(x['rule_id']))), tileIds(gone.t, K.quiet).filter((x) => RETIRED_IDS.includes(x))], 'a retired id makes no notification, event row, draft or tile').toEqual([[], [], [], []]);
    // Mood changes no flag.
    const happy = withSaga(t, K.quiet, { engagementSentiment: 'ENTHUSIASTIC', interviewSentiment: 'POSITIVE', engagementScore: 95, lastEngagementReading: { score: 95, timestamp: H(-1) } });
    expect.soft(told(pass(happy, { also: [K.quiet] }).t, QUIET, K.quiet).length > 0, 'a candidate with a happy mood and 5 days of silence is still flagged').toBe(true);
    const sad = withSaga(t, K.today, { engagementSentiment: 'DISENGAGED', interviewSentiment: 'NEGATIVE', engagementScore: 5, lastEngagementReading: { score: 5, previous: 80, timestamp: H(-DAY * 20) } });
    const sp = pass(sad, { also: [K.today] });
    expect.soft([notifRows(sp.t).filter((n) => n['candidateId'] === K.today && /quiet|Strong|cooling|drop/i.test(String(n['title']))), tileIds(sp.t, K.today).filter((x) => /QUIET|DROP|COOL|HIPO|FAST|RISK/.test(x))], 'a candidate heard from today with a DISENGAGED mood and an old reading gets no flag').toEqual([[], []]);
    // The old calculator and every mood read are gone from the code that judges flags.
    for (const f of ['evaluateIntelligenceRules/index.js', 'getIntelligenceTiles/index.js', 'monitorTalentFlowSLAs/index.js']) expect.soft(text('lambda', f).match(MOOD) ?? [], `lambda/${f} names no mood signal and no CANDIDATE_DAYS_SINCE_RESPONSE`).toEqual([]);
    for (const f of ['intelligence-rules.mjs', 'standard-rules.mjs']) expect.soft(text('lambda', 'shared', f).match(MOOD) ?? [], `lambda/shared/${f} names none either`).toEqual([]);
    expect.soft(existsSync(join(REPO, 'lambda', 'captureSentiment')), 'captureSentiment itself stays (nothing reads it for flags)').toBe(true);
    // REC-17.1 (NH-325, child lock rec-17.1): each Lambda's own retired filter, checked on its own (withAddedRules drops the ids first, so the
    // runs above pass without them), and the two lists of retired ids.
    const FROM_RULES = /(import\s*\{[^}]*\bRETIRED\b[^}]*\}\s*from|\{[^}]*\bRETIRED\b[^}]*\}\s*=\s*await\s+import\s*\()\s*['"]\.\.\/shared\/intelligence-rules\.mjs['"]/;
    for (const f of ['evaluateIntelligenceRules/index.js', 'getIntelligenceTiles/index.js']) {
      const src = ONE(text('lambda', f));
      expect.soft(FROM_RULES.test(src), `lambda/${f} takes RETIRED from ../shared/intelligence-rules.mjs`).toBe(true);
      expect.soft(/\bRETIRED\.includes\(\s*\w+\.id\s*\)/.test(src), `lambda/${f} skips a rule whose id is in RETIRED (RETIRED.includes(<rule>.id))`).toBe(true);
    }
    const idsOf = (src: string, name: string) => [...(src.match(new RegExp(`export\\s+const\\s+${name}\\s*=\\s*\\[([^\\]]*)\\]`))?.[1] ?? '').matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]).sort();
    expect.soft(idsOf(text('lambda', 'shared', 'intelligence-rules.mjs'), 'RETIRED'), 'RETIRED in lambda/shared/intelligence-rules.mjs holds the six retired ids').toEqual([...RETIRED_IDS].sort());
    expect.soft(idsOf(text('lambda', 'shared', 'standard-rules.mjs'), 'RETIRED_RULE_IDS'), 'RETIRED_RULE_IDS in lambda/shared/standard-rules.mjs holds the same six').toEqual([...RETIRED_IDS].sort());
  });

  // ---------------------------------------------------------------- AC-12

  test('AC-12 Company walk: company B changes and sees nothing of A; the company of every write comes from the owned row, never the request; the writers run only after success', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    const p = pass(t, { also: [K.quiet, K.lateB, K.strong, K.hm2] });
    expect.soft(notifRows(p.t).filter((n) => n['ruleId'] === QUIET && n['candidateId'] === K.lateB).every((n) => n['tenant_id'] === B), 'B\'s flags carry B').toBe(true);
    expect.soft(notifRows(p.t).filter((n) => [QUIET, STRONG].includes(String(n['ruleId'])) && [K.quiet, K.strong, K.hm2].includes(n['candidateId'])).every((n) => n['tenant_id'] === A), 'A\'s flags carry A').toBe(true);
    expect.soft(firings(p.t).filter((f) => f['candidate_id'] === K.lateB).map((f) => [f['tenant_id'], f['PK']]), 'B\'s event row is B\'s').toEqual([[B, `TENANT#${B}`]]);
    expect.soft(checkIns(p.t).filter((x) => x['candidate_id'] === K.lateB).every((x) => x['tenant_id'] === B) && checkIns(p.t).filter((x) => x['candidate_id'] !== K.lateB).every((x) => x['tenant_id'] === A), 'drafts carry their own company').toBe(true);
    const bTiles = tiles(C.recruiterB, p.t, { query: FORGED_A.query, headers: FORGED_A.headers });
    expect.soft((bodyOf(bTiles).tiles as any[]).filter((x) => [K.quiet, K.strong, K.hm2].includes(x.entityId)), 'B\'s Recruiter naming A: none of A\'s tiles').toEqual([]);
    expect.soft((bodyOf(tiles(C.recruiter, p.t, { query: FORGED_B.query, headers: FORGED_B.headers })).tiles as any[]).filter((x) => x.entityId === K.lateB), 'A\'s Recruiter naming B: none of B\'s').toEqual([]);
    expect.soft(bodyOf(drafts(DRAFT.list, C.recruiterB, { headers: FORGED_A.headers, query: FORGED_A.query }, p.t)).drafts.filter((x: any) => x.candidateId !== K.lateB), 'B\'s Recruiter lists only B\'s drafts').toEqual([]);
    // The record and the replied route through B's caller.
    expect.soft([statusOf(record(C.recruiterB, K.quiet, t)), bodyOf(record(C.recruiterB, K.quiet, t))], 'B\'s Recruiter reading A\'s record: 404').toEqual([404, NOT_FOUND]);
    // A guest's vote and the offer path write the candidate of the interview's or offer's own company.
    const guestT = withRows(t, [interviewRow({ id: 'iv-17-gb', cand: K.lateB, at: H(-5), panel: [], guest: token(18), company: B } as any), linkRow(token(18), K.lateB, 'iv-17-gb', H(-5), { company: B })]);
    const gb = guestVote(token(18), voteBody(), guestT);
    expect.soft([statusOf(gb), heardOf(gb.tables, K.lateB).source, heardOf(gb.tables, K.quiet)], 'a guest vote on B\'s interview writes B\'s candidate and never A\'s').toEqual([200, 'INTERVIEW_DONE', { at: H(-DAY * 5), source: 'APPLIED' }]);
    // The helper, as text.
    const lh = ONE(text('lambda', 'shared', 'last-heard.mjs'));
    expect.soft(lh.length > 0, 'lambda/shared/last-heard.mjs exists').toBe(true);
    expect.soft(/export (async )?function markHeardFrom\(\s*tenantId\s*,\s*candidateId\s*,\s*source\s*,\s*at/.test(lh), 'with markHeardFrom(tenantId, candidateId, source, at)').toBe(true);
    expect.soft(/ownsRow\(/.test(lh), 'it checks the row with ownsRow').toBe(true);
    expect.soft(lh.includes('tenant_id = :t'), 'its UpdateItem carries tenant_id = :t').toBe(true);
    expect.soft(lh.includes('attribute_not_exists(last_heard_from_at) OR last_heard_from_at < :at'), 'and only moves the date forward').toBe(true);
    expect.soft(lh.match(/\b(event|headers|queryStringParameters|pathParameters|requestContext)\b|\bbody\b/g) ?? [], 'it reads nothing from a request').toEqual([]);
    expect.soft(/ConditionalCheckFailedException/.test(lh), 'a refused condition is success').toBe(true);
    for (const [file, what] of [[['recruitment-actions', 'offers.mjs'], 'the offer answer'], [['recruitment-actions', 'add-candidate.mjs'], 'adding a candidate'], [['interview-scoring.mjs'], 'the last vote']] as const) {
      const src = text('lambda', 'shared', ...file);
      expect.soft(/markHeardFrom|last_heard_from_at/.test(src), `${what} sets the date`).toBe(true);
    }
    expect.soft(/markHeardFrom/.test(text('lambda', 'scheduleInterview', 'int01.mjs')), 'marking an interview done sets the date').toBe(true);
    const scoring = text('lambda', 'shared', 'interview-scoring.mjs');
    const call = scoring.indexOf('markHeardFrom(');
    const skip = scoring.indexOf('ConditionalCheckFailedException', call);
    expect.soft(call > scoring.indexOf("'SET #s = :done") && skip > call, 'in interview-scoring.mjs the call sits after the done write and before its ConditionalCheckFailedException catch (a skipped write calls nothing)').toBe(true);
    const offers = text('lambda', 'shared', 'recruitment-actions', 'offers.mjs');
    const afterAnswer = offers.slice(offers.indexOf("case 'answer'"), offers.indexOf("case 'withdraw'"));
    expect.soft(/markHeardFrom/.test(afterAnswer) && !/WITHDRAWN['"]?\s*\)?\s*&&[^\n]*markHeardFrom/.test(afterAnswer), 'the offer answer calls it, for ACCEPTED and DECLINED only').toBe(true);
    const handler = handlerOfRoute(REPLIED);
    const src = handler ? [text('lambda', handler, 'index.js'), text('lambda', handler, 'index.mjs')].join('\n') : '';
    expect.soft(/requireTenant/.test(src) && /ownsRow/.test(src) && /markHeardFrom/.test(src), 'the replied route\'s Lambda uses requireTenant, ownsRow and markHeardFrom').toBe(true);
  });

  // ---------------------------------------------------------------- AC-13

  test('AC-13 No paid model, no names in logs: no model client in the files of this card, Bedrock refused, and the lines of every run hold ids and numbers only', async ({}, testInfo) => {
    once(testInfo.project.name);
    for (const f of CARD_FILES()) {
      const src = text(...f);
      if (!src) continue;
      expect.soft(src.match(MODEL) ?? [], `${f.join('/')} names no model client`).toEqual([]);
    }
    expect.soft(existsSync(join(REPO, 'lambda', 'shared', 'last-heard.mjs')), 'lambda/shared/last-heard.mjs exists').toBe(true);
    const t = world();
    const p = pass(t, { also: [K.quiet, K.strong] });
    const rep = replied(W.recU, K.quiet, t);
    const hm = replied(C.hmC1, K.hm2, t);
    const runs = [p.m, p.e!, rep, hm, tiles(C.recruiter, p.t), record(W.recU, K.quiet, t)];
    for (const r of runs) {
      expect.soft(r.error, say(r)).toBeUndefined();
      expect.soft(r.calls.filter((c: any) => /bedrock|textract|comprehend|http/i.test(String(c.service))), 'no model or web call').toEqual([]);
      expect.soft(logsOf(r).join('\n').replace(/ruleName: '[^']*'/g, ''), 'no name, address or phone in a log line (a rule\'s own name is not a person\'s)').not.toMatch(/Quin|Quiet|Sipho|Strong|Warehouse|@|candidate\.test|\+27/);
    }
    const lines = logsOf(rep).filter((l) => /last.?heard|replied/i.test(l)).join('\n');
    expect.soft(lines, 'the replied route logs ids and codes only').not.toMatch(/@|Quin|Quiet/);
  });

  // ---------------------------------------------------------------- AC-14

  const ids = () => JSON.parse(text('pepla-web', 'e2e', 'acceptance', 'support', 'rec-17', 'dev-ids.json') || '{}') as Record<string, string>;
  test('AC-14 pepla-dev: the seed puts the quiet, today, strong, interview-booked and old-row candidates back each run, one set per width (text check), and Terraform sets the go-live day', async ({}, testInfo) => {
    once(testInfo.project.name);
    const d = ids();
    expect.soft(Object.keys(d).sort(), 'dev-ids.json names the seeded candidates, one quiet candidate per width').toEqual(['bQuiet', 'future', 'oldNoField', 'quietDesktop', 'quietPhone', 'strong', 'today'].sort());
    expect.soft(Object.values(d).every((v) => /^CAND-REC17DEV[0-9A-Z]{14,}$/.test(v)) && new Set(Object.values(d)).size === Object.values(d).length, 'each is a made-up candidate id, all different').toBe(true);
    const src = text('scripts', 'ci', 'seed-dev.py');
    const start = src.indexOf('def seed_rec17(');
    expect(start, 'seed-dev.py has seed_rec17').toBeGreaterThan(-1);
    const end = src.indexOf('\ndef ', start + 10);
    const fn = src.slice(start, end === -1 ? undefined : end);
    expect.soft(src.slice(src.indexOf('def main(')), 'main() calls seed_rec17').toMatch(/seed_rec17\(\s*ddb\s*,/);
    expect.soft(fn, 'it reads support/rec-17/dev-ids.json').toMatch(/rec-17[\s\S]*dev-ids\.json/);
    expect.soft(fn, 'the quiet ones heard from 8 days ago, written with the field and source APPLIED').toMatch(/last_heard_from_at[\s\S]*days\s*=\s*8|days\s*=\s*8[\s\S]*last_heard_from_at/);
    expect.soft(fn, 'one has a panel score of 4.5').toMatch(/finalScore[\s\S]*4\.5/);
    expect.soft(fn, 'one has an interview booked for next week').toMatch(/INTERVIEW#/);
    expect.soft(fn, 'the old candidate is made 30 days before the go-live day').toMatch(/oldNoField|old_no_field/);
    expect.soft(fn, 'and its row is written without last_heard_from_at').toMatch(/old[\s\S]*?(del|pop|without|no field|omit)/i);
    expect.soft(fn, 'it clears what the last run made (flags, drafts, markers) so the check can run again').toMatch(/delete_item/);
    expect.soft(fn.includes('scan(') || fn.includes('Scan'), 'it scans nothing (the ids are known)').toBe(false);
    expect.soft(Object.keys(d).includes('bQuiet') && /bQuiet|b_quiet/.test(fn), 'company B has a quiet candidate of its own').toBe(true);
    const tfv = text('talent-flow-infra', 'env', 'dev.tfvars');
    expect.soft(/last_heard_counts_from\s*=\s*"\d{4}-\d{2}-\d{2}"/.test(tfv), 'dev.tfvars sets last_heard_counts_from to a day').toBe(true);
  });

  test('AC-14 The test logins on pepla-dev: the founding Recruiter has the gone-quiet flag for the seeded 8-day candidate with the days and source in the why; "replied" clears it; B\'s login gets 404 and sees none of A\'s; the old row has no flag @pepla-dev', async ({ page }, testInfo) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers this in AC-1 to AC-13.');
    test.setTimeout(8 * 60_000);
    const phone = testInfo.project.name !== 'desktop-1280';
    const d = ids();
    const mine = phone ? d['quietPhone']! : d['quietDesktop']!;
    const envOf = (k: string) => process.env[k] ?? '';
    const login = (p: string) => ({ email: envOf(`${p}_EMAIL`), password: envOf(`${p}_PASSWORD`) });
    const logins = { hr: login('E2E_HR'), companyB: login('E2E_HR_B') };
    for (const [who, l] of Object.entries(logins)) expect(l.email && l.password, `the ${who} test login is set`).toBeTruthy();
    const { devEnv } = await import('./support/ten-02/dev');
    const { region, clientId } = devEnv();
    const appEnv = readFileSync(join(REPO, 'pepla-web', 'src', 'environments', 'environment.ts'), 'utf8');
    const tfApi = (/talentFlowApiUrl\s*:\s*['"`]([^'"`]+)['"`]/.exec(appEnv)?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
    expect(tfApi, 'pepla-web\'s talentFlowApiUrl points at pepla-dev\'s TalentFlow API').toMatch(/^https:\/\/[^/]+\.execute-api\./);
    const signIn = async (l: { email: string; password: string }) => {
      const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
        data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: l.email, PASSWORD: l.password } }),
      });
      expect(r.status(), 'signs in at Cognito').toBe(200);
      return ((await r.json()) as any).AuthenticationResult.IdToken as string;
    };
    const call = async (token: string, method: string, path: string) => page.request.fetch(`${tfApi}${path}`, { method, headers: { Authorization: `Bearer ${token}` } });
    const [hr, companyB] = await Promise.all([signIn(logins.hr), signIn(logins.companyB)]);
    const tileOfId = async (id: string, rule = QUIET) => {
      // limit=1000: with no limit a Recruiter gets the 100 newest snapshots only, and the seeded candidates' snapshots (written when the dev seed ran,
      // up to an hour before this test) fall off that page once other dev tests have written 100 newer ones (run 47262927733: snapshotCount 100).
      const r = await call(hr, 'GET', '/v1/intelligence/tiles?limit=1000');
      expect(r.status(), 'GET /v1/intelligence/tiles').toBe(200);
      return ((await r.json()) as any).tiles.find((x: any) => x.entityId === id && x.ruleId === rule);
    };
    let tile: any;
    for (let i = 0; i < 24 && !tile; i++) { tile = await tileOfId(mine); if (!tile) await page.waitForTimeout(10_000); }
    expect(tile, 'the Recruiter has the gone-quiet flag for the seeded candidate').toBeTruthy();
    expect.soft(tile.title, 'with the approved words (the name is the seeded one)').toMatch(/ has gone quiet$/);
    const sv = seen(tile.why);
    expect.soft([typeof sv['DAYS_SINCE_HEARD_FROM'], sv['DAYS_SINCE_HEARD_FROM'] >= 8, sv['LAST_HEARD_FROM_SOURCE']], 'the why shows the days (8 or more) and the source').toEqual(['number', true, 'APPLIED']);
    expect.soft(await tileOfId(d['today']!), 'the candidate heard from today has no flag').toBeUndefined();
    // The old row has no date, so it counts from the go-live day (dev.tfvars), not from the day it was made (30 days earlier). That holds for
    // the first 5 days after go-live (no flag); after that the flag is right, and its days must be the days since go-live, never 30 or more.
    const goLiveDay = /last_heard_counts_from\s*=\s*"(\d{4}-\d{2}-\d{2})"/.exec(text('talent-flow-infra', 'env', 'dev.tfvars'))?.[1] ?? '';
    expect(goLiveDay, 'dev.tfvars sets last_heard_counts_from to a day').toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const daysBack = () => Math.floor((Date.now() - Date.parse(`${goLiveDay}T00:00:00.000Z`)) / 86_400_000);
    const before = daysBack();
    const oldTile = await tileOfId(d['oldNoField']!);
    const after = daysBack();
    if (after < 5) {
      expect.soft(oldTile, 'the old row with no field (30 days before go-live) has no flag: go-live holds').toBeUndefined();
    } else if (oldTile) {
      // Five days or more since go-live: the flag is allowed, and it reads from go-live (one more day is fine if midnight passed during the run).
      const days = seen(oldTile.why)['DAYS_SINCE_HEARD_FROM'];
      expect.soft([days >= before, days <= after + 1, seen(oldTile.why)['LAST_HEARD_FROM_SOURCE']], 'the old row\'s flag counts from the go-live day, not from the day it was made').toEqual([true, true, 'APPLIED']);
    }
    expect.soft(await tileOfId(d['future']!), 'a candidate with an interview booked next week has no flag').toBeUndefined();
    expect.soft((await tileOfId(d['strong']!, STRONG))?.title, 'the strong candidate (4.5) has the strong flag').toBe('Strong candidate going quiet');
    // B's login.
    const bt = await call(companyB, 'GET', '/v1/intelligence/tiles');
    expect.soft(((await bt.json()) as any).tiles.filter((x: any) => Object.values(d).includes(x.entityId) && x.entityId !== d['bQuiet']), 'B\'s login sees none of A\'s candidates').toEqual([]);
    const bPress = await call(companyB, 'POST', `/v1/candidates/${mine}/replied`);
    expect.soft(bPress.status(), 'B\'s login pressing "replied" on A\'s candidate: 404').toBe(404);
    expect.soft(await tileOfId(mine), 'and A\'s flag is still there').toBeTruthy();
    // Press it as A's Recruiter.
    const press = await call(hr, 'POST', `/v1/candidates/${mine}/replied`);
    expect(press.status(), 'A\'s Recruiter presses "replied": 200').toBe(200);
    const stored = ((await press.json()) as any).last_heard_from;
    expect.soft(stored?.source, 'HR_RECORDED').toBe('HR_RECORDED');
    let gone = false;
    for (let i = 0; i < 12 && !gone; i++) { gone = !(await tileOfId(mine)); if (!gone) await page.waitForTimeout(5_000); }
    expect.soft(gone, 'the next read has no flag for that candidate').toBe(true);
  });

  // ---------------------------------------------------------------- AC-15

  test('AC-15 Extras: no wildcard action was added; the go-live variable is an environment variable only, on the Lambdas that read it; no data rows in Terraform; the date is read only for rows without the field', async ({}, testInfo) => {
    once(testInfo.project.name);
    // No IAM role gets a wildcard DynamoDB action, and no new role is made for the writers.
    const all = policyLines() as Record<string, { role: string; pairs?: string[] }>;
    const wild = Object.entries(all).flatMap(([k, v]) => (v.pairs ?? []).filter((l) => /^Allow dynamodb:[^ ]*\*/.test(l) || /^Allow \*/.test(l)).map((l) => `${k}: ${l}`));
    expect.soft(wild, 'no policy line allows a wildcard DynamoDB action or every action').toEqual([]);
    const tf = ['talent-flow-infra', 'infra'].flatMap((dir) => (existsSync(join(REPO, dir)) ? require('node:fs').readdirSync(join(REPO, dir)).filter((n: string) => n.endsWith('.tf')).map((n: string) => text(dir, n)) : []));
    const all2 = tf.join('\n');
    expect.soft(all2.match(/aws_dynamodb_table_item/g) ?? [], 'no Terraform table data row').toEqual([]);
    const vars = text('talent-flow-infra', 'variables.tf');
    expect.soft(/variable\s+"last_heard_counts_from"\s*\{[\s\S]*?\}/.test(vars), 'variable "last_heard_counts_from" is declared').toBe(true);
    expect.soft(/variable\s+"last_heard_counts_from"\s*\{[^}]*type\s*=\s*string/.test(vars) && /variable\s+"last_heard_counts_from"\s*\{[^}]*default\s*=\s*""/.test(vars), 'a string whose default is empty (unset means createdAt only)').toBe(true);
    const readers = ['evaluateIntelligenceRules', 'getIntelligenceTiles', 'monitorTalentFlowSLAs', 'getCandidate'];
    const lambdaTf = tf.join('\n');
    for (const fn of readers) {
      // function_name is a quoted name or a local that holds it (locals.tf).
      const local = text('talent-flow-infra', 'locals.tf').match(new RegExp(`(tf_lambda_\\w+)\\s*=\\s*"${fn}"`))?.[1];
      const names = [`"${fn}"`, ...(local ? [`local\\.${local}`] : [])].join('|');
      const found = [...lambdaTf.matchAll(new RegExp(`resource\\s+"aws_lambda_function"\\s+"[^"]*"\\s*\\{[\\s\\S]*?function_name\\s*=\\s*(${names})\\s*\\n[\\s\\S]*?\\n\\}`, 'g'))].map((m) => m[0]);
      expect.soft(found.length > 0 && found.every((b) => /LAST_HEARD_COUNTS_FROM\s*=\s*var\.last_heard_counts_from/.test(b)), `${fn} gets LAST_HEARD_COUNTS_FROM from the variable`).toBe(true);
    }
    expect.soft((lambdaTf.match(/LAST_HEARD_COUNTS_FROM/g) ?? []).length, 'and only those four Lambdas').toBe(readers.length);
    const lh = text('lambda', 'shared', 'last-heard.mjs');
    expect.soft(lh.includes('LAST_HEARD_COUNTS_FROM'), 'the variable is read in the helper').toBe(true);
    for (const f of ['evaluateIntelligenceRules/index.js', 'getIntelligenceTiles/index.js', 'monitorTalentFlowSLAs/index.js', 'getCandidate/index.js']) expect.soft(text('lambda', f).includes('LAST_HEARD_COUNTS_FROM'), `lambda/${f} does not read the variable itself (one reader: the helper)`).toBe(false);
    // Behaviour: a row that has the field is never read from the go-live day.
    const t = world();
    const late = pass(t, { also: [K.quiet], env: { LAST_HEARD_COUNTS_FROM: '2026-11-23' } });
    expect.soft(told(late.t, QUIET, K.quiet).length > 0, 'a row with the field, with the go-live day today: still quiet (the day only fills in missing fields)').toBe(true);
    // The child locks this card adds are named in cards/rec-17.md and checked free before any push.
    expect.soft(text('pepla-web', 'e2e', 'acceptance', 'cards', 'rec-17.md').includes('git ls-remote'), 'cards/rec-17.md says the lock names are checked with git ls-remote').toBe(true);
  });
});
