import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { attributes, blocks, stripComments, tfFiles } from './support/infra-harness';
import { common, expectOnly, grants, lambdaNamed, list, resources, roleOf, settingsOf } from './support/ten-01/tf';
import { policyLines } from './support/rec-04/iam';
import { REC10_KEYS, REC10_KMS_READER, isRec10Grant, isRec10Policy } from './support/rec-10/grants';
import {
  A, B, C, CONFIG, IDEM, NAME, PENDING, REPO, ROLE, ROLES, RUN_NAME, STATE, TENANTS, WHO,
  acceptDocument, bedrockOf, bodyOf, callEvent, callFn, callTogether, chat, claimsOf, ctxOf, decide, decideEvent, describe, inDays, invokesOf, list as listActions,
  pendingOf, plain, proposal, publishedOf, resolve, rowsOf, runDirect, sagaOf, statusOf, tables, toolResults, toolsGiven, withRows, writesOf, writesTo,
  type Run, type Tables, type Who,
} from './support/rec-10/harness';
import { isNh528RobotCheck } from './support/nh-528/older'; // child lock nh-528.1

/**
 * REC-10 · Proposals that run: an approved Batsi proposal does the work, as the person who approved it (Jira NH-244). Tier red.
 * One test per acceptance criterion (more where a criterion has parts), written from the card before any code.
 * Spec: /mnt/project-files/onboarding-cards/specs/REC-10.md (1 Dec 2026, spec check round 2 passed, R-1 to R-3 written in). Notes: cards/rec-10.md.
 *
 * AC-1 to AC-11 have no screen: every test runs once, at desktop-1280, and never on pepla-dev. The Lambda tests run the real handlers,
 * each call in its own Node process (a cold Lambda), against a fake AWS (support/rec-10/fake-aws, copied from CHAT-05's, code added only):
 * DynamoDB over rows as DynamoDB stores them, a Lambda client that runs the real runApprovedAction against the same tables, EventBridge,
 * and Bedrock that answers only from a script the test wrote. Nothing reaches AWS or any AI service.
 * AC-12 runs on pepla-dev only, at both widths, each width on its own seeded rows (support/rec-10/dev-ids.json).
 *
 * Pinned by the test writer where the spec leaves a choice (the reasons are in cards/rec-10.md):
 *  - T1  runApprovedAction's handler is lambda/runApprovedAction/index.mjs; proposeAction is exported by lambda/shared/proposals.mjs; the
 *        registry in each chat resolver is the export TOOL_KINDS (name -> 'READ' | 'DRAFT' | 'PROPOSE' | 'PARK').
 *  - T2  runApprovedAction answers { run_status, error_code?, result_ref? }; approveAgentAction stores result_ref on the row.
 *  - T3  The run Lambda is named by RUN_FUNCTION_NAME (a setting). The test gives it a name that is not the folder name.
 *  - T4  Terraform names: aws_lambda_function.run_approved_action (role aws_iam_role.run_approved_action),
 *        aws_iam_role_policy.approve_agent_action_rec10, aws_iam_role_policy.naleko_ai_chat_rec10.
 *  - T5  A decline of a Recruitment row by a Recruiter who did not ask is allowed (spec check S-2): 200 REJECTED.
 *  - T6  runApprovedAction's timeout is below approveAgentAction's (spec check S-3).
 *  - T7  show_records is one of today's chat tools (spec check S-6).
 *  - T8  A DRAFT_OFFER whose candidate left Offer ends REFUSED with STALE or NOT_IN_OFFER, and no offer is made (spec check S-7).
 *  - T9  runApprovedAction answers REFUSED NOT_ALLOWED when the claims' company is not the row's (rule 3, requireTenant must equal the row's).
 * Locked once accepted: see cards/rec-10.md.
 */

const once = (testInfo: { project: { name: string } }) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the Lambdas against a fake AWS and reads files.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const here = __dirname;
const text = (rel: string) => (existsSync(join(REPO, rel)) ? readFileSync(join(REPO, rel), 'utf8') : '');
const day = (d: number) => new Date(Date.now() + d * 86400_000).toISOString().slice(0, 10);
const sorted = (a: unknown[]) => [...a].sort();
const ids = (who: Who) => WHO[who];
const nameOfWho = (who: Who) => `${WHO[who].first} ${WHO[who].last}`;

// ------------------------------------------------------------------------------------------------ the proposals used below

const MOVE = { id: 'act-rec10-move-0001', type: 'MOVE_STAGE', params: { candidate_id: C.screen, to: 'INTERVIEW', reason: 'Strong phone call' }, candidateId: C.screen, candidateName: NAME.screen, expected: 'SCREENING' };
const NOT_HIRED = { id: 'act-rec10-nothired-0001', type: 'NOT_HIRED', params: { candidate_id: C.decide, reason: 'NOT_RIGHT_SKILLS', note: 'Missed the baking test' }, candidateId: C.decide, candidateName: NAME.decide, expected: 'SCREENING' };
const offerParams = () => ({ candidate_id: C.offer, salary: 240000, currency: 'ZAR', start_date: day(40), expiry_date: day(20), benefits: 'Medical aid' });
const OFFER = () => ({ id: 'act-rec10-offer-0001', type: 'DRAFT_OFFER', params: offerParams(), candidateId: C.offer, candidateName: NAME.offer, expected: 'OFFER' });
const ADD = { id: 'act-rec10-add-0001', type: 'ADD_CANDIDATE', params: { first_name: 'Lindiwe', last_name: 'Nkosi', email: 'lindiwe.nkosi@mail.example', role_id: ROLE.a, source: 'Referral' }, candidateName: 'Lindiwe Nkosi' };
const HIGH = { id: 'act-rec10-high-0001', type: 'MOVE_STAGE', params: { candidate_id: C.interview, to: 'OFFER', reason: 'Great interviews' }, candidateId: C.interview, candidateName: NAME.interview, expected: 'INTERVIEW' };
const FOUR = () => [MOVE, NOT_HIRED, OFFER(), ADD];

const rowOf = (t: Tables, id: string) => pendingOf(t).find((r) => r['actionId'] === id);
const historyOf = (t: Tables, cid: string) => rowsOf(t, STATE).filter((r) => r['PK'] === `CANDIDATE#${cid}` && String(r['SK']).startsWith('STAGE#'));
const offersOf = (t: Tables, cid: string) => rowsOf(t, STATE).filter((r) => String(r['PK']).startsWith('OFFER#') && r['candidate_id'] === cid);
const added = (t: Tables) => rowsOf(t, STATE).filter((r) => r['SK'] === 'SAGA' && r['firstName'] === 'Lindiwe');
/** Writes to the tables a run may change the candidate, offer or interview data in. */
const effectWrites = (r: Run) => [...writesTo(r, STATE), ...writesTo(r, IDEM), ...writesTo(r, CONFIG), ...writesTo(r, ROLES)];
const payloadOf = (r: Run) => invokesOf(r)[0]?.payload;
/** A row that has been claimed for `who` (approveAgentAction's claim), for runApprovedAction called directly. */
const claimed = (p: Parameters<typeof proposal>[0], who: Who = 'r2') => proposal({ ...p, status: 'APPROVED', run: 'RUNNING', approvedBy: WHO[who].email });
const runPayload = (id: string, who: Who = 'r2', tenant = A, claims: Record<string, unknown> = claimsOf(who)) => ({ action_id: id, tenant_id: tenant, claims });

test.describe('REC-10 · Proposals that run (Lambda tests)', () => {
  // ---------------------------------------------------------------------------------------------- AC-1

  test('AC-1 For each of the four types: R1 asks, R2 approves, the core runs once, the row ends RAN with result_ref, the effect exists', async ({}, testInfo) => {
    once(testInfo);
    for (const p of FOUR()) {
      const t = withRows([proposal(p)]);
      const r = decide('approve', 'r2', p.id, t);
      expect(statusOf(r), `${p.type}: R2's approve answers 200 (${describe(r)})`).toBe(200);
      expect(bodyOf(r), `${p.type}: the answer`).toMatchObject({ status: 'APPROVED', action_id: p.id, run_status: 'RAN' });
      expect(bodyOf(r)?.error_code, `${p.type}: no error code`).toBeUndefined();
      const inv = invokesOf(r);
      expect(inv.length, `${p.type}: runApprovedAction is invoked once`).toBe(1);
      expect(inv[0]!.functionName, `${p.type}: by the name in RUN_FUNCTION_NAME (T3)`).toBe(RUN_NAME);
      expect(inv[0]!.invocationType, `${p.type}: and waited for (RequestResponse)`).toBe('RequestResponse');
      expect(inv[0]!.maxAttempts, `${p.type}: with a client that never sends it twice (maxAttempts 1)`).toBe(1);
      const row = rowOf(r.tables, p.id)!;
      expect(row, `${p.type}: the row`).toMatchObject({ status: 'APPROVED', run_status: 'RAN', approved_by: WHO.r2.email });
      expect(row['result_ref']?.kind, `${p.type}: result_ref names what it made`).toBe(p.type === 'DRAFT_OFFER' ? 'OFFER' : 'CANDIDATE');
      expect(typeof row['result_ref']?.id === 'string' && row['result_ref'].id !== '', `${p.type}: result_ref has an id`).toBe(true);
      if (p.type === 'MOVE_STAGE') {
        expect(sagaOf(r.tables, C.screen)?.['currentStage'], 'MOVE_STAGE: the candidate is one stage on (Interview)').toBe('INTERVIEW');
        expect(historyOf(r.tables, C.screen).length, 'MOVE_STAGE: one history entry (the core ran once)').toBe(1);
        expect(row['result_ref'].id, 'MOVE_STAGE: result_ref is the candidate').toBe(C.screen);
      }
      if (p.type === 'NOT_HIRED') {
        const s = sagaOf(r.tables, C.decide)!;
        expect(s['not_hired_pending'], 'NOT_HIRED: recorded and waiting for the second person').toMatchObject({ reason_code: 'NOT_RIGHT_SKILLS' });
        expect(s['currentStage'], 'NOT_HIRED: the candidate is not moved yet (confirm stays a screen step)').toBe('SCREENING');
        expect(row['result_ref'].id, 'NOT_HIRED: result_ref is the candidate').toBe(C.decide);
      }
      if (p.type === 'DRAFT_OFFER') {
        const offers = offersOf(r.tables, C.offer);
        expect(offers.length, 'DRAFT_OFFER: one offer is made').toBe(1);
        expect(offers[0], 'DRAFT_OFFER: in DRAFT, with the proposed terms').toMatchObject({ state: 'DRAFT', salary: 240000, currency: 'ZAR', start_date: day(40), expiry_date: day(20) });
        expect(row['result_ref'].id, 'DRAFT_OFFER: result_ref is the offer').toBe(offers[0]!['offer_id']);
      }
      if (p.type === 'ADD_CANDIDATE') {
        const made = added(r.tables);
        expect(made.length, 'ADD_CANDIDATE: one candidate is added').toBe(1);
        expect(made[0], 'ADD_CANDIDATE: in Applied, on the proposed role, in company A').toMatchObject({ currentStage: 'APPLIED', role_id: ROLE.a, tenant_id: A, lastName: 'Nkosi' });
        expect(row['result_ref'].id, 'ADD_CANDIDATE: result_ref is the new candidate').toBe(made[0]!['candidateId']);
      }
      const ev = publishedOf(r, 'proposal.approved');
      expect(ev.length, `${p.type}: proposal.approved is published once`).toBe(1);
      const detail = ev[0]!.detail ?? {};
      expect(detail, `${p.type}: its detail`).toMatchObject({ action_id: p.id, type: p.type, run_status: 'RAN', tenant_id: A });
      if (p.type !== 'ADD_CANDIDATE') expect(detail['candidate_id'], `${p.type}: the event carries candidate_id`).toBe(p.candidateId);
      expect(detail['document_id'] ?? detail['employee_id'], `${p.type}: and no document_id or employee_id`).toBeUndefined();
      expect(JSON.stringify(detail), `${p.type}: and no candidate name`).not.toContain(p.candidateName.split(' ')[1]!);
    }
  });

  // ---------------------------------------------------------------------------------------------- AC-2

  test('AC-2 The effect is done as the approver: R2\'s user_id in the history, BATSI and R1 on the row, R2\'s name on a drafted offer', async ({}, testInfo) => {
    once(testInfo);
    const moved = decide('approve', 'r2', MOVE.id, withRows([proposal(MOVE)]));
    expect(statusOf(moved), describe(moved)).toBe(200);
    const h = historyOf(moved.tables, C.screen)[0]!;
    expect(h['by'] ?? h['actor'], 'the history names R2\'s user_id').toBe(WHO.r2.userId);
    expect([WHO.r2.staff, WHO.r2.sub, WHO.r1.userId], 'not R2\'s staff id or sub, and not R1').not.toContain(h['by'] ?? h['actor']);
    expect(sagaOf(moved.tables, C.screen)?.['updatedBy'] ?? WHO.r2.userId, 'the candidate row, where it names a person, names R2').toBe(WHO.r2.userId);
    expect(rowOf(moved.tables, MOVE.id), 'the proposal names the agent and the person who asked').toMatchObject({ proposed_by_kind: 'BATSI', proposed_by_id: 'ask-batsi', proposed_by_person: WHO.r1.userId });

    const nh = decide('approve', 'r2', NOT_HIRED.id, withRows([proposal(NOT_HIRED)]));
    expect(sagaOf(nh.tables, C.decide)?.['not_hired_pending']?.by, 'Not hired is recorded by R2').toBe(WHO.r2.userId);

    const o = OFFER();
    const off = decide('approve', 'r2', o.id, withRows([proposal(o)]));
    const offer = offersOf(off.tables, C.offer)[0]!;
    expect(offer, 'the offer is drafted by R2 (R-1)').toMatchObject({ drafted_by: WHO.r2.userId, drafted_by_name: nameOfWho('r2') });
    expect(offer['history']?.[0], 'and its history entry names R2 (R-1)').toMatchObject({ by: WHO.r2.userId, by_name: nameOfWho('r2'), to: 'DRAFT' });

    const add = decide('approve', 'r2', ADD.id, withRows([proposal(ADD)]));
    expect(added(add.tables)[0]?.['added_by'], 'the added candidate names R2').toBe(WHO.r2.userId);
  });

  test('AC-2 The stand-in event carries the ten claims unchanged, from the approver\'s sign-in and nothing else', async ({}, testInfo) => {
    once(testInfo);
    const ev = decideEvent('approve', 'r2', MOVE.id);
    ev.body = JSON.stringify({ claims: claimsOf('r1'), tenant_id: B, user_id: WHO.r1.userId });
    const r = callEvent('approveAgentAction', ev, { tables: withRows([proposal(MOVE)]) });
    expect(statusOf(r), describe(r)).toBe(200);
    const payload = payloadOf(r);
    expect(Object.keys(payload ?? {}).sort(), 'the payload is { action_id, tenant_id, claims }').toEqual(['action_id', 'claims', 'tenant_id']);
    expect(payload.action_id, 'action_id').toBe(MOVE.id);
    expect(payload.tenant_id, 'tenant_id is the approver\'s company, not the body\'s').toBe(A);
    const mine = claimsOf('r2');
    for (const k of ['cognito:groups', 'custom:isAdmin', 'custom:roles', 'user_id', 'sub', 'token_use', 'email', 'tenant_id', 'given_name', 'family_name']) {
      expect(payload.claims?.[k], `claim ${k} reaches runApprovedAction unchanged`).toEqual(mine[k]);
    }
    expect(historyOf(r.tables, C.screen)[0]?.['by'], 'and the core used them (R2\'s user_id, not the body\'s)').toBe(WHO.r2.userId);
  });

  test('AC-2 runApprovedAction with the claims of HR without the Recruitment tick ends REFUSED NOT_ALLOWED with no effect', async ({}, testInfo) => {
    once(testInfo);
    const r = runDirect(runPayload(MOVE.id, 'hrA'), withRows([claimed(MOVE, 'hrA')]));
    expect(r.error, 'it never throws').toBeUndefined();
    expect(r.response, 'REFUSED NOT_ALLOWED').toMatchObject({ run_status: 'REFUSED', error_code: 'NOT_ALLOWED' });
    expect(effectWrites(r), 'nothing is written to a candidate, offer or setting table').toEqual([]);
    expect(sagaOf(r.tables, C.screen)?.['currentStage'], 'the candidate stays in Screening').toBe('SCREENING');
    // Company A with Recruitment off: the same refusal (requireModule), no effect.
    const off = runDirect(runPayload(MOVE.id), withRows([claimed(MOVE)], tables(['onboarding', 'ask_batsi'])));
    expect(off.response?.run_status, 'Recruitment off: REFUSED').toBe('REFUSED');
    expect(effectWrites(off), 'Recruitment off: no effect').toEqual([]);
    // The hiring manager (manager + tick, no hr_staff) of these candidates: the run's own role check (requireRecruiter) must refuse
    // before any core, including createOffer, whose role check lives in its handler, not in the core.
    for (const p of [MOVE, OFFER()]) {
      const hm = runDirect(runPayload(p.id, 'hmA'), withRows([claimed(p, 'hmA')]));
      expect(hm.response, `${p.type} with the hiring manager's claims: REFUSED NOT_ALLOWED`).toMatchObject({ run_status: 'REFUSED', error_code: 'NOT_ALLOWED' });
      expect(effectWrites(hm), `${p.type}: no effect`).toEqual([]);
    }
    // A token of company B with a row of company A in A's payload: the token's company must equal the row's (T9: NOT_ALLOWED).
    const other = runDirect(runPayload(MOVE.id, 'recB', A), withRows([claimed(MOVE, 'recB')]));
    expect(other.response, 'a company B token on company A\'s row: REFUSED NOT_ALLOWED').toMatchObject({ run_status: 'REFUSED', error_code: 'NOT_ALLOWED' });
    expect(effectWrites(other), 'and no effect').toEqual([]);
    const addB = { ...ADD, params: { ...ADD.params, role_id: ROLE.b } };
    const cross = runDirect(runPayload(ADD.id, 'recB', A), withRows([claimed(addB, 'recB')]));
    expect(cross.response, 'a company A row naming company B\'s role, run with a B token: REFUSED NOT_ALLOWED').toMatchObject({ run_status: 'REFUSED', error_code: 'NOT_ALLOWED' });
    expect(added(cross.tables), 'and no candidate is added in either company').toEqual([]);
  });

  test('AC-2 Interview to Offer with a required interview not done ends REFUSED INTERVIEWS_INCOMPLETE (the core\'s code), no effect', async ({}, testInfo) => {
    once(testInfo);
    const r = decide('approve', 'r2', HIGH.id, withRows([proposal(HIGH)]));
    expect(statusOf(r), describe(r)).toBe(200);
    expect(bodyOf(r), 'the answer carries the core\'s code').toMatchObject({ status: 'APPROVED', run_status: 'REFUSED', error_code: 'INTERVIEWS_INCOMPLETE' });
    expect(rowOf(r.tables, HIGH.id), 'and the row').toMatchObject({ run_status: 'REFUSED', error_code: 'INTERVIEWS_INCOMPLETE' });
    expect(sagaOf(r.tables, C.interview)?.['currentStage'], 'the candidate stays in Interview').toBe('INTERVIEW');
    expect(historyOf(r.tables, C.interview), 'no history entry').toEqual([]);
    expect(JSON.stringify(r.response), 'the answer is a code, never a message from the core').not.toMatch(/Conflict|required interview/i);
  });

  test('AC-2 A failed run is FAILED RUN_FAILED: the invoke throws, the run Lambda fails, or no run function is set', async ({}, testInfo) => {
    once(testInfo);
    for (const [what, opts] of [['the invoke throws (timeout)', { invokeFail: 'throw' }], ['the function fails', { invokeFail: 'function-error' }], ['no RUN_FUNCTION_NAME', { env: { RUN_FUNCTION_NAME: '' } }]] as const) {
      const r = decide('approve', 'r2', MOVE.id, withRows([proposal(MOVE)]), opts as any);
      expect(statusOf(r), `${what}: still 200 (${describe(r)})`).toBe(200);
      expect(bodyOf(r), `${what}: FAILED RUN_FAILED`).toMatchObject({ status: 'APPROVED', run_status: 'FAILED', error_code: 'RUN_FAILED' });
      expect(JSON.stringify(bodyOf(r)), `${what}: no detail leaks`).not.toMatch(/boom|424556617428|timed out/i);
      expect(rowOf(r.tables, MOVE.id)?.['run_status'], `${what}: the row says FAILED`).toBe('FAILED');
      expect(invokesOf(r).length, `${what}: never sent twice`).toBeLessThanOrEqual(1);
    }
  });

  // ---------------------------------------------------------------------------------------------- AC-3

  test('AC-3 Who may answer: only a Recruiter who did not ask; everyone else is refused and the row does not change', async ({}, testInfo) => {
    once(testInfo);
    const t = withRows([proposal(MOVE)]);
    const before = rowOf(t, MOVE.id);
    const cases: [Who, number, string][] = [
      ['hmA', 403, 'Only HR can answer a proposal'], ['adminA', 403, 'Only HR can answer a proposal'], ['empA', 403, 'Only HR can answer a proposal'],
      ['hrA', 403, 'Forbidden'], ['r1', 403, 'Forbidden'], ['tfHrA', 403, 'Only HR can answer a proposal'], ['recB', 404, ''],
    ];
    for (const [who, code, error] of cases) {
      for (const verb of ['approve', 'reject'] as const) {
        const r = decide(verb, who, MOVE.id, t);
        expect(statusOf(r), `${verb} by ${who}: ${code} (${describe(r)})`).toBe(code);
        if (error) expect(bodyOf(r)?.error, `${verb} by ${who}: "${error}"`).toBe(error);
        expect(rowOf(r.tables, MOVE.id), `${verb} by ${who}: the row does not change`).toEqual(before);
        expect(invokesOf(r), `${verb} by ${who}: nothing runs`).toEqual([]);
        expect(effectWrites(r), `${verb} by ${who}: no effect`).toEqual([]);
        expect(publishedOf(r), `${verb} by ${who}: no event`).toEqual([]);
      }
    }
  });

  test('AC-3 A Recruitment row is missing from the list for HR without the tick and for company B; the tick shows it', async ({}, testInfo) => {
    once(testInfo);
    const t = withRows([proposal(MOVE), acceptDocument('act-rec10-doc-0001'), proposal({ ...ADD, id: 'act-rec10-add-b', tenant: B, by: 'recB' })]);
    const idsOf = (r: Run) => (bodyOf(r)?.items ?? []).map((i: any) => i.action_id);
    const hr = listActions('hrA', t);
    expect(statusOf(hr), describe(hr)).toBe(200);
    expect(idsOf(hr), 'HR without the tick: no Recruitment row, today\'s rows still there').toEqual(['act-rec10-doc-0001']);
    const b = listActions('recB', t);
    expect(idsOf(b), 'company B: only its own row').toEqual(['act-rec10-add-b']);
    const tf = listActions('tfHrA', t);
    expect(statusOf(tf), `the old TalentFlow HR group with the tick but no hr_staff: refused at the route as today (${describe(tf)})`).toBe(403);
    expect(idsOf(tf), 'and no row').toEqual([]);
    const r2 = listActions('r2', t);
    expect(sorted(idsOf(r2)), 'R2: both of company A\'s rows').toEqual(sorted([MOVE.id, 'act-rec10-doc-0001']));
  });

  // ---------------------------------------------------------------------------------------------- AC-4

  test('AC-4 Exactly once: a second approve, a decline after approve and an approve after decline answer 409 and run nothing', async ({}, testInfo) => {
    once(testInfo);
    const first = decide('approve', 'r2', MOVE.id, withRows([proposal(MOVE)]));
    expect(bodyOf(first)?.run_status, describe(first)).toBe('RAN');
    for (const verb of ['approve', 'reject'] as const) {
      const again = decide(verb, 'r2', MOVE.id, first.tables);
      expect(statusOf(again), `${verb} after approve: 409 (${describe(again)})`).toBe(409);
      expect(invokesOf(again), `${verb} after approve: nothing runs`).toEqual([]);
      expect(effectWrites(again), `${verb} after approve: no effect`).toEqual([]);
    }
    const declined = decide('reject', 'r2', MOVE.id, withRows([proposal(MOVE)]));
    expect(statusOf(declined), `R2 may decline (T5): ${describe(declined)}`).toBe(200);
    expect(bodyOf(declined), 'declined').toMatchObject({ status: 'REJECTED', action_id: MOVE.id });
    expect(publishedOf(declined, 'proposal.rejected')[0]?.detail, 'proposal.rejected carries candidate_id').toMatchObject({ action_id: MOVE.id, candidate_id: C.screen });
    const late = decide('approve', 'r2', MOVE.id, declined.tables);
    expect(statusOf(late), 'approve after decline: 409').toBe(409);
    expect(invokesOf(late), 'approve after decline: nothing runs').toEqual([]);
    expect(sagaOf(late.tables, C.screen)?.['currentStage'], 'the candidate stays in Screening').toBe('SCREENING');
  });

  test('AC-4 Two approves at once run the core once', async ({}, testInfo) => {
    once(testInfo);
    const r = callTogether('approveAgentAction', [decideEvent('approve', 'r2', MOVE.id), decideEvent('approve', 'r2', MOVE.id)], { tables: withRows([proposal(MOVE)]) });
    expect(r.error, 'neither throws').toBeUndefined();
    expect(sorted([statusOf(r, 0), statusOf(r, 1)]), 'one 200 and one 409').toEqual([200, 409]);
    expect(invokesOf(r).length, 'runApprovedAction is invoked once').toBe(1);
    expect(historyOf(r.tables, C.screen).length, 'the candidate moves once').toBe(1);
  });

  test('AC-4 runApprovedAction runs only a row claimed for the caller: anything else is REFUSED NOT_CLAIMED, another company NOT_FOUND', async ({}, testInfo) => {
    once(testInfo);
    const rows: [string, ReturnType<typeof proposal>][] = [
      ['PENDING_APPROVAL', proposal(MOVE)],
      ['REJECTED', proposal({ ...MOVE, status: 'REJECTED' })],
      ['APPROVED but not RUNNING (RAN)', proposal({ ...MOVE, status: 'APPROVED', run: 'RAN', approvedBy: WHO.r2.email })],
      ['APPROVED with no run_status', proposal({ ...MOVE, status: 'APPROVED', approvedBy: WHO.r2.email })],
      ['approved by someone else', proposal({ ...MOVE, status: 'APPROVED', run: 'RUNNING', approvedBy: WHO.hrA.email })],
    ];
    for (const [what, row] of rows) {
      const r = runDirect(runPayload(MOVE.id), withRows([row]));
      expect(r.response, `${what}: REFUSED NOT_CLAIMED`).toMatchObject({ run_status: 'REFUSED', error_code: 'NOT_CLAIMED' });
      expect(effectWrites(r), `${what}: no core is called`).toEqual([]);
      expect(writesTo(r, PENDING), `${what}: and the row is not written by the run`).toEqual([]);
    }
    const b = runDirect(runPayload(MOVE.id, 'r2', B), withRows([claimed(MOVE)]));
    expect(b.response, 'a row of A with tenant_id B in the payload: NOT_FOUND').toMatchObject({ run_status: 'REFUSED', error_code: 'NOT_FOUND' });
    expect(effectWrites(b), 'and no core is called').toEqual([]);
    for (const bad of [null, {}, { action_id: MOVE.id }, { action_id: MOVE.id, tenant_id: A }, 'text']) {
      const r = runDirect(bad, withRows([claimed(MOVE)]));
      expect(r.error, `payload ${JSON.stringify(bad)}: never throws`).toBeUndefined();
      expect(r.response?.run_status, `payload ${JSON.stringify(bad)}: REFUSED`).toBe('REFUSED');
      expect(effectWrites(r), `payload ${JSON.stringify(bad)}: no effect`).toEqual([]);
    }
    const ok = runDirect(runPayload(MOVE.id), withRows([claimed(MOVE)]));
    expect(ok.response, 'the same row, claimed for R2: it runs').toMatchObject({ run_status: 'RAN', result_ref: { kind: 'CANDIDATE', id: C.screen } });
    expect(Object.keys(ok.response ?? {}).sort(), 'and the answer is codes only (T2)').toEqual(['result_ref', 'run_status']);
    expect(writesTo(ok, PENDING), 'runApprovedAction never writes the proposal row').toEqual([]);
  });

  // ---------------------------------------------------------------------------------------------- AC-5

  test('AC-5 Stale: a MOVE_STAGE, NOT_HIRED or DRAFT_OFFER whose candidate has moved since it was proposed runs no core', async ({}, testInfo) => {
    once(testInfo);
    const moved = (cid: string, stage: string) => {
      const t = tables();
      t[STATE] = t[STATE]!.map((r) => (plain(r)['candidateId'] === cid && plain(r)['SK'] === 'SAGA' ? { ...r, currentStage: { S: stage } } : r));
      return t;
    };
    for (const [p, stage] of [[MOVE, 'INTERVIEW'], [NOT_HIRED, 'INTERVIEW']] as const) {
      const r = decide('approve', 'r2', p.id, withRows([proposal(p)], moved(p.candidateId, stage)));
      expect(bodyOf(r), `${p.type}: REFUSED STALE (${describe(r)})`).toMatchObject({ status: 'APPROVED', run_status: 'REFUSED', error_code: 'STALE' });
      expect(effectWrites(r), `${p.type}: no core is called`).toEqual([]);
    }
    const o = OFFER();
    const r = decide('approve', 'r2', o.id, withRows([proposal(o)], moved(C.offer, 'INTERVIEW')));
    expect(bodyOf(r)?.run_status, `DRAFT_OFFER: REFUSED (${describe(r)})`).toBe('REFUSED');
    expect(['STALE', 'NOT_IN_OFFER'], 'DRAFT_OFFER: STALE or NOT_IN_OFFER (T8)').toContain(bodyOf(r)?.error_code);
    expect(offersOf(r.tables, C.offer), 'DRAFT_OFFER: no offer is made').toEqual([]);
  });

  // ---------------------------------------------------------------------------------------------- AC-6

  test('AC-6 proposeAction refuses never types, unknown types, a move to Hired or Not hired and an extra field, and writes nothing', async ({}, testInfo) => {
    once(testInfo);
    const never = ['RECORD_HIRED', 'HIRED', 'CONFIRM_NOT_HIRED', 'APPROVE_OFFER', 'SEND_OFFER', 'ANSWER_OFFER', 'WITHDRAW_OFFER', 'SEND_EMAIL', 'DELETE_CANDIDATE',
      'CHANGE_SETTING', 'SCHEDULE_INTERVIEW', 'FLAG_RISK', 'ACCEPT_DOCUMENT', 'MADE_UP', 'move_stage'];
    const invalid: Record<string, unknown>[] = [
      { type: 'MOVE_STAGE', params: { candidate_id: C.screen, to: 'HIRED', reason: 'x' } },
      { type: 'MOVE_STAGE', params: { candidate_id: C.screen, to: 'NOT_HIRED', reason: 'x' } },
      { type: 'MOVE_STAGE', params: { candidate_id: C.screen, to: 'INTERVIEW', reason: 'x', tenant_id: B } },
      { type: 'MOVE_STAGE', params: { candidate_id: C.screen, to: 'INTERVIEW' } },
      { type: 'NOT_HIRED', params: { candidate_id: C.decide, reason: 'NOT_A_REASON' } },
      { type: 'DRAFT_OFFER', params: { ...offerParams(), state: 'SENT' } },
      { type: 'ADD_CANDIDATE', params: { ...ADD.params, candidate_id: C.screen } },
    ];
    const calls = [...never.map((type) => [ctxOf('r1'), { type, params: { candidate_id: C.screen } }]), ...invalid.map((p) => [ctxOf('r1'), p])];
    const r = callFn('shared/proposals.mjs', 'proposeAction', calls);
    expect(r.error, `the module loads (${r.error?.message})`).toBeUndefined();
    never.forEach((type, i) => expect(r.answers?.[i], `${type}: UNKNOWN_PROPOSAL`).toEqual({ result: { error_code: 'UNKNOWN_PROPOSAL' } }));
    invalid.forEach((p, i) => expect(r.answers?.[never.length + i], `${JSON.stringify(p).slice(0, 90)}: INVALID_PROPOSAL`).toEqual({ result: { error_code: 'INVALID_PROPOSAL' } }));
    expect(writesOf(r), 'nothing is written').toEqual([]);
  });

  test('AC-6 A stored row of a type that is not in this card answers today\'s 409 at approve, with no row change', async ({}, testInfo) => {
    once(testInfo);
    for (const type of ['SEND_OFFER', 'RECORD_HIRED', 'CHANGE_SETTING', 'SCHEDULE_INTERVIEW']) {
      const p = { ...MOVE, id: `act-rec10-${type.toLowerCase()}`, type };
      const t = withRows([proposal(p)]);
      const r = decide('approve', 'r2', p.id, t);
      expect(statusOf(r), `${type}: 409 (${describe(r)})`).toBe(409);
      expect(bodyOf(r)?.error, `${type}: today's line`).toBe('This proposal cannot be approved here');
      expect(rowOf(r.tables, p.id), `${type}: the row does not change`).toEqual(rowOf(t, p.id));
      expect(invokesOf(r), `${type}: nothing runs`).toEqual([]);
    }
    // A Recruitment row whose params no longer fit the schema is refused by the run: INVALID_PROPOSAL, no core.
    const bad = runDirect(runPayload(MOVE.id), withRows([claimed({ ...MOVE, params: { ...MOVE.params, to: 'HIRED' } })]));
    expect(bad.response, 'a stored MOVE_STAGE to HIRED: REFUSED INVALID_PROPOSAL').toMatchObject({ run_status: 'REFUSED', error_code: 'INVALID_PROPOSAL' });
    expect(effectWrites(bad), 'and no core is called').toEqual([]);
  });

  test('AC-6 Text check: runApprovedAction and shared/proposals.mjs import no Hired, confirm, offer-answer, send or delete path', async ({}, testInfo) => {
    once(testInfo);
    for (const rel of ['lambda/runApprovedAction/index.mjs', 'lambda/shared/proposals.mjs']) {
      const src = stripComments(text(rel));
      expect(src, `${rel} exists`).not.toBe('');
      for (const name of ['confirmNotHired', 'actOnOffer', 'expireOffers', 'recordHired', 'markHired', 'hireCandidate', 'sendOffer', 'answerOffer', 'deleteCandidate']) {
        expect(src, `${rel} does not use ${name}`).not.toMatch(new RegExp(`\\b${name}\\b`));
      }
      expect(src, `${rel} imports no email or SES client`).not.toMatch(/client-ses|client-sesv2|postmark|sendNotification|interview-email/i);
      expect(src, `${rel} uses no delete`).not.toMatch(/DeleteItemCommand|BatchWriteItemCommand|DeleteCommand/);
    }
  });

  // ---------------------------------------------------------------------------------------------- AC-7

  const TODAY_TOOLS = ['list_employees', 'get_employee', 'assess_employee_risk', 'list_verifications', 'get_verification_summary', 'query_audit_log', 'get_high_risk_report', 'onboard_new_employee', 'show_records'];
  const SIX = ['list_candidates', 'list_roles', 'propose_move_stage', 'propose_not_hired', 'propose_draft_offer', 'propose_add_candidate'];

  test('AC-7 Ask Batsi\'s tools: a Recruiter with the module on gets today\'s tools plus the six; anyone else gets exactly today\'s', async ({}, testInfo) => {
    once(testInfo);
    const answer = { answers: [{ text: 'Here is what I found.' }] };
    const r1 = chat('r1', answer);
    expect(statusOf(r1), describe(r1)).toBe(200);
    expect(sorted(toolsGiven(r1) ?? []), 'R1 with Recruitment on: today\'s tools and the six (T7)').toEqual(sorted([...TODAY_TOOLS, ...SIX]));
    const hr = chat('hrA', answer);
    expect(statusOf(hr), describe(hr)).toBe(200);
    expect(sorted(toolsGiven(hr) ?? []), 'HR without the tick: exactly today\'s').toEqual(sorted(TODAY_TOOLS));
    const off = chat('r1', answer, tables(['onboarding', 'ask_batsi']));
    expect(statusOf(off), describe(off)).toBe(200);
    expect(sorted(toolsGiven(off) ?? []), 'R1 with Recruitment off: exactly today\'s').toEqual(sorted(TODAY_TOOLS));
    for (const who of ['hmA', 'empA', 'tfHrA', 'recB'] as const) {
      const r = chat(who, answer);
      expect(statusOf(r), `${who}: refused by the chat as today (${describe(r)})`).toBe(403);
      expect(bedrockOf(r), `${who}: no model call`).toEqual([]);
    }
    const defs = (bedrockOf(r1).find((c) => c.kind === 'answer')?.body?.tools ?? []).filter((t: any) => SIX.includes(t.name));
    for (const d of defs) {
      expect(String(d.description ?? '').length, `${d.name} has a description`).toBeGreaterThan(10);
      expect(d.input_schema?.type, `${d.name} has an input schema`).toBe('object');
    }
  });

  test('AC-7 A propose tool writes exactly one proposal row from the token, and nothing to a candidate, offer or interview table', async ({}, testInfo) => {
    once(testInfo);
    const r = chat('r1', { answers: [{ tool: { name: 'propose_move_stage', input: { candidate_id: C.screen, to: 'INTERVIEW', reason: 'Strong phone call', tenant_id: B } } }, { text: 'I proposed it.' }] });
    expect(statusOf(r), describe(r)).toBe(200);
    // A field the schema does not know is refused, so the model's tenant_id never reaches a row; try again without it.
    const r2 = chat('r1', { answers: [{ tool: { name: 'propose_move_stage', input: { candidate_id: C.screen, to: 'INTERVIEW', reason: 'Strong phone call' } } }, { text: 'I proposed it.' }] });
    expect(statusOf(r2), describe(r2)).toBe(200);
    expect(writesTo(r, PENDING), 'with a tenant_id from the model: nothing is written').toEqual([]);
    expect(toolResults(r)[0], 'and the model gets INVALID_PROPOSAL').toEqual({ error_code: 'INVALID_PROPOSAL' });
    const writes = writesTo(r2, PENDING);
    expect(writes.length, 'one write to naleko-pending-actions').toBe(1);
    const row = pendingOf(r2.tables)[0]!;
    expect(row, 'the row (rule 6)').toMatchObject({
      type: 'MOVE_STAGE', params: { candidate_id: C.screen, to: 'INTERVIEW', reason: 'Strong phone call' }, candidate_id: C.screen, candidate_name: NAME.screen, expected: 'SCREENING',
      tenant_id: A, proposed_by_kind: 'BATSI', proposed_by_id: 'ask-batsi', proposed_by_person: WHO.r1.userId, status: 'PENDING_APPROVAL',
    });
    expect(Math.abs(row['expiresAt'] - inDays(14)), 'expiresAt is 14 days out').toBeLessThan(120);
    expect(typeof row['createdAt'], 'createdAt is set').toBe('string');
    // Today's number hiding in the chat (nalekoAiChat/pii-sanitiser.mjs, 8 to 11 digits) masks a random id whose first part is all digits
    // (about 1 run in 40), so that one masked form is accepted too; anything else is still red.
    const id = String(row['actionId']);
    const masked = /^[0-9]{8}-/.test(id) ? id.replace(/^[0-9]{8}/, '[ACCOUNT-REDACTED]') : id;
    const told = toolResults(r2)[0];
    expect(told, 'the model gets data only').toEqual({ status: 'PENDING_APPROVAL', action_id: told?.action_id === masked ? masked : id });
    for (const t of [STATE, 'talent-flow-pending-actions', IDEM, ROLES, CONFIG]) expect(writesTo(r2, t), `nothing is written to ${t}`).toEqual([]);
    expect(sagaOf(r2.tables, C.screen)?.['currentStage'], 'the candidate is not moved').toBe('SCREENING');
  });

  test('AC-7 The other propose tools: ADD_CANDIDATE reads the role and stores no candidate_id; another company\'s candidate is NOT_FOUND', async ({}, testInfo) => {
    once(testInfo);
    const steps = (who: Who) => ({ tool: '', context: { tenantId: WHO[who].c, staffId: WHO[who].staff, sub: WHO[who].sub, event: ctxOf(who).event } });
    const ctx = steps('r1').context;
    const r = resolve('nalekoAiChat', {
      calls: [
        { tool: 'propose_add_candidate', args: ADD.params, context: ctx },
        { tool: 'propose_not_hired', args: NOT_HIRED.params, context: ctx },
        { tool: 'propose_draft_offer', args: offerParams(), context: ctx },
        { tool: 'propose_move_stage', args: { candidate_id: C.b, to: 'INTERVIEW', reason: 'x' }, context: ctx },
        { tool: 'propose_add_candidate', args: { ...ADD.params, role_id: ROLE.b }, context: ctx },
      ],
    });
    expect(r.error, `the resolver loads (${r.error?.message})`).toBeUndefined();
    const [add, nh, offer, otherCandidate, otherRole] = r.answers ?? [];
    for (const [what, a] of [['add', add], ['not hired', nh], ['offer', offer]] as const) expect(a?.result?.status, `${what}: PENDING_APPROVAL`).toBe('PENDING_APPROVAL');
    expect(otherCandidate?.result, 'company B\'s candidate: NOT_FOUND').toEqual({ error_code: 'NOT_FOUND' });
    expect(otherRole?.result, 'company B\'s role: NOT_FOUND').toEqual({ error_code: 'NOT_FOUND' });
    const rows = pendingOf(r.tables);
    expect(rows.length, 'three rows').toBe(3);
    const addRow = rows.find((x) => x['type'] === 'ADD_CANDIDATE')!;
    expect(addRow, 'ADD_CANDIDATE: candidate_name from the names (R-2)').toMatchObject({ candidate_name: 'Lindiwe Nkosi', tenant_id: A, proposed_by_person: WHO.r1.userId });
    expect('candidate_id' in addRow || 'expected' in addRow, 'ADD_CANDIDATE: no candidate_id and no expected (R-2)').toBe(false);
    expect(rows.find((x) => x['type'] === 'DRAFT_OFFER')?.['expected'], 'DRAFT_OFFER stores expected').toBe('OFFER');
    expect(rows.find((x) => x['type'] === 'NOT_HIRED')?.['expected'], 'NOT_HIRED stores expected').toBe('SCREENING');
    expect(writesTo(r, STATE), 'no candidate or offer is written').toEqual([]);
  });

  test('AC-7 A propose or read tool called for someone who may not have it writes nothing (HR without the tick, Recruitment off)', async ({}, testInfo) => {
    once(testInfo);
    const ctx = (who: Who) => ({ tenantId: WHO[who].c, staffId: WHO[who].staff, sub: WHO[who].sub, event: ctxOf(who).event });
    const r = resolve('nalekoAiChat', { calls: [...SIX.map((tool) => ({ tool, args: tool === 'propose_move_stage' ? MOVE.params : {}, context: ctx('hrA') }))] });
    expect(r.error, `the resolver loads (${r.error?.message})`).toBeUndefined();
    (r.answers ?? []).forEach((a, i) => expect(a.result ?? a.error, `${SIX[i]} for HR without the tick: refused`).toMatchObject({ error_code: expect.stringMatching(/NOT_ALLOWED|FORBIDDEN/) }));
    expect(writesOf(r), 'nothing is written').toEqual([]);
    const off = resolve('nalekoAiChat', { calls: [{ tool: 'propose_move_stage', args: MOVE.params, context: ctx('r1') }] }, tables(['onboarding', 'ask_batsi']));
    expect(off.answers?.[0]?.result?.error_code, 'Recruitment off: refused').toMatch(/NOT_ALLOWED|FORBIDDEN|MODULE_OFF/);
    expect(writesOf(off), 'Recruitment off: nothing is written').toEqual([]);
  });

  test('AC-7 Default-deny in both resolvers: every tool has a kind, and a name with no kind runs nothing and answers UNKNOWN_TOOL', async ({}, testInfo) => {
    once(testInfo);
    const KINDS = ['READ', 'DRAFT', 'PROPOSE', 'PARK'];
    const naleko = { tenantId: A, staffId: WHO.r1.staff, sub: WHO.r1.sub, event: ctxOf('r1').event };
    const tf = { tenantId: A, staffId: WHO.r1.staff };
    for (const [lambda, ctx] of [['nalekoAiChat', naleko], ['talentFlowAiChat', tf]] as const) {
      const r = resolve(lambda, {
        inject: { approve_everything: 'write', update_salary: 'write', get_secret_list: 'read' },
        calls: ['approve_everything', 'update_salary', 'get_secret_list', 'delete_candidate', 'toString', '__proto__', 'constructor'].map((tool) => ({ tool, args: {}, context: ctx })),
      });
      expect(r.error, `${lambda}: the resolver loads (${r.error?.message})`).toBeUndefined();
      expect(r.kinds, `${lambda}: exports its registry TOOL_KINDS (T1)`).toBeTruthy();
      for (const name of r.toolMap ?? []) expect(KINDS, `${lambda}: TOOL_MAP.${name} has a registry kind`).toContain(r.kinds?.[name]);
      for (const name of Object.keys(r.kinds ?? {})) expect(r.toolMap, `${lambda}: the registry names only tools that exist (${name})`).toContain(name);
      (r.answers ?? []).forEach((a, i) => expect(a, `${lambda}: call ${i} (a name with no kind) answers UNKNOWN_TOOL`).toEqual({ result: { error_code: 'UNKNOWN_TOOL' } }));
      expect(r.calls.filter((c) => c.service === 'injected'), `${lambda}: no injected tool ran`).toEqual([]);
      expect(writesOf(r), `${lambda}: nothing is written`).toEqual([]);
    }
  });

  test('AC-7 Today\'s tools answer as before: the three parked tools still write talent-flow-pending-actions, the draft tool still drafts', async ({}, testInfo) => {
    once(testInfo);
    const tf = { tenantId: A, staffId: WHO.r1.staff };
    const r = resolve('talentFlowAiChat', {
      calls: [
        { tool: 'schedule_interview', args: { candidateId: C.interview, type: 'TECHNICAL' }, context: tf },
        { tool: 'flag_sla_risk', args: { candidateId: C.screen, reason: 'Slow' }, context: tf },
        { tool: 'update_config', args: { configType: 'STAGE_CONFIG', data: {} }, context: tf },
      ],
    });
    expect(r.error, `the resolver loads (${r.error?.message})`).toBeUndefined();
    (r.answers ?? []).forEach((a, i) => expect(a.result, `park tool ${i}: PENDING_APPROVAL as today`).toMatchObject({ status: 'PENDING_APPROVAL' }));
    const parked = rowsOf(r.tables, 'talent-flow-pending-actions');
    expect(sorted(parked.map((p) => p['toolName'])), 'three rows in talent-flow-pending-actions').toEqual(sorted(['schedule_interview', 'flag_sla_risk', 'update_config']));
    expect(parked.every((p) => p['tenant_id'] === A && p['status'] === 'PENDING_APPROVAL'), 'each in company A, waiting').toBe(true);
    expect(writesTo(r, PENDING), 'nothing in naleko-pending-actions').toEqual([]);
    expect(writesTo(r, STATE), 'nothing in talent-flow-state').toEqual([]);
    const n = resolve('nalekoAiChat', { calls: [{ tool: 'onboard_new_employee', args: { firstName: 'Kabelo', lastName: 'Moloi', email: 'kabelo.moloi@mail.example', department: 'Bakery' }, context: { tenantId: A, staffId: WHO.hrA.staff, event: ctxOf('hrA').event } }] });
    expect(n.answers?.[0]?.result?.message ?? n.answers?.[0]?.result, 'onboard_new_employee still answers a draft to confirm').toBeTruthy();
    expect(writesOf(n), 'and writes nothing').toEqual([]);
  });

  // ---------------------------------------------------------------------------------------------- AC-8

  test('AC-8 No new model path: the run, the approve, proposals and the cores import no model client or the AI guard', async ({}, testInfo) => {
    once(testInfo);
    const files = ['lambda/runApprovedAction/index.mjs', 'lambda/approveAgentAction/index.mjs', 'lambda/shared/proposals.mjs',
      ...readdirSync(join(REPO, 'lambda/shared/recruitment-actions')).filter((f) => /\.m?js$/.test(f)).map((f) => `lambda/shared/recruitment-actions/${f}`)];
    for (const rel of files) {
      const src = stripComments(text(rel));
      expect(src, `${rel} exists`).not.toBe('');
      expect(src, `${rel} imports no Bedrock client`).not.toMatch(/client-bedrock|bedrock-runtime|BedrockRuntime/);
      expect(src, `${rel} imports no model SDK`).not.toMatch(/@anthropic-ai|openai|InvokeModel/);
      expect(src, `${rel} imports no AI guard`).not.toMatch(/ai-guard/);
    }
    // The files importing the guard are today's (develop 52cd5b5).
    const guarded: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(join(REPO, dir), { withFileTypes: true })) {
        if (e.name === 'node_modules') continue;
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) walk(rel);
        else if (/\.m?js$/.test(e.name) && /from\s+['"][^'"]*ai-guard(\.mjs)?['"]/.test(readFileSync(join(REPO, rel), 'utf8'))) guarded.push(rel);
      }
    };
    walk('lambda');
    const today = JSON.parse(readFileSync(join(here, 'support', 'rec-10', 'baseline-52cd5b5.json'), 'utf8')).guardImporters as string[];
    // Child lock of nh-390 (NH-390 step A): createCompany and its shared code import the guard only for isRobotEmail (the blackhole address check, as createEmployee and resendInvite do); nh-390.spec.ts AC-A13 pins that.
    // Child lock rec-10.2 (NH-306 step A): nalekoAiChat's onboarding code moves to lambda/shared/batsi-onboarding/ and each old file there
    // becomes a bare re-export. A moved file that imports the guard counts as nalekoAiChat's; nalekoAiChat/intent-classifier.mjs leaves the set
    // only when it is a bare re-export of the shared copy (its model call then goes through nalekoAiChat's own guarded client). nh-306 AC-11 judges the move.
    const ONB = 'lambda/shared/batsi-onboarding/';
    const reExportOnly = (rel: string) => stripComments(text(rel)).trim() === `export * from '../shared/batsi-onboarding/${rel.split('/').pop()}';`;
    const movedGuarded = guarded.filter((f) => f.startsWith(ONB));
    expect.soft(movedGuarded.filter((f) => !['chat.mjs', 'intent-classifier.mjs'].includes(f.slice(ONB.length))), 'in the moved folder only the chat and the intent classifier may import the AI guard').toEqual([]);
    const todayNow = today.filter((f) => !(f === 'lambda/nalekoAiChat/intent-classifier.mjs' && reExportOnly(f)));
    expect(sorted(guarded.filter((f) => !['lambda/createCompany/index.mjs', 'lambda/shared/create-company.mjs', 'lambda/signUpStart/index.mjs', 'lambda/selfSignUpCompany/index.mjs' /* child lock nh-396.1: NH-396 step A's test-address check (isRobotEmail); nh-396.spec.ts AC-A14 judges it */, 'lambda/readRequestProof/index.mjs' /* child lock rec-10.3: NH-379's proof reader, its Textract and model calls behind the guard; nh-379.spec.ts AC-3, AC-4 and AC-12 judge it */].includes(f) && !isNh528RobotCheck(f) /* child lock nh-528.1: sendPhoneAlert's test-address check (isRobotEmail) and nothing else of the guard; nh-528.spec.ts AC-15 judges it */ && !f.startsWith(ONB))), 'the files importing the AI guard are today\'s set').toEqual(sorted(todayNow));
    // The run makes no model call: an approve with no model answers given still runs (Bedrock refuses every send here).
    const r = decide('approve', 'r2', MOVE.id, withRows([proposal(MOVE)]));
    expect(bodyOf(r)?.run_status, describe(r)).toBe('RAN');
    expect(bedrockOf(r), 'no model call on the approve path').toEqual([]);
  });

  // ---------------------------------------------------------------------------------------------- AC-9

  test('AC-9 Expiry: 14 days when proposed; past it the list shows EXPIRED and approve and decline answer 409 EXPIRED; 90 days once decided', async ({}, testInfo) => {
    once(testInfo);
    const made = callFn('shared/proposals.mjs', 'proposeAction', [[ctxOf('r1'), { type: 'MOVE_STAGE', params: MOVE.params }]]);
    expect(made.answers?.[0]?.result?.status, `proposeAction (${JSON.stringify(made.answers?.[0])})`).toBe('PENDING_APPROVAL');
    const row = pendingOf(made.tables)[0]!;
    expect(Math.abs(row['expiresAt'] - inDays(14)), 'created with expiresAt 14 days out (epoch seconds)').toBeLessThan(120);

    const old = withRows([proposal({ ...MOVE, expires: inDays(-1) })]);
    const l = listActions('r2', old);
    expect((bodyOf(l)?.items ?? []).find((i: any) => i.action_id === MOVE.id)?.status, 'the list shows EXPIRED').toBe('EXPIRED');
    for (const verb of ['approve', 'reject'] as const) {
      const r = decide(verb, 'r2', MOVE.id, old);
      expect(statusOf(r), `${verb} of an expired row: 409 (${describe(r)})`).toBe(409);
      expect(bodyOf(r)?.status, `${verb}: status EXPIRED`).toBe('EXPIRED');
      expect(invokesOf(r), `${verb}: nothing runs`).toEqual([]);
      expect(writesOf(r), `${verb}: nothing is written`).toEqual([]);
    }
    for (const verb of ['approve', 'reject'] as const) {
      const r = decide(verb, 'r2', MOVE.id, withRows([proposal(MOVE)]));
      expect(Math.abs(rowOf(r.tables, MOVE.id)!['expiresAt'] - inDays(90)), `after ${verb}: expiresAt is 90 days out`).toBeLessThan(120);
    }
  });

  // ---------------------------------------------------------------------------------------------- AC-10

  test('AC-10 The list: a Recruitment row carries the rule 9 fields, proposed_by_me for the asker, no title or body; Accept document as today', async ({}, testInfo) => {
    once(testInfo);
    const done = decide('approve', 'r2', OFFER().id, withRows([proposal(OFFER())])).tables;
    const t = withRows([proposal(MOVE), proposal(ADD), acceptDocument('act-rec10-doc-0001')], done);
    const items = (who: Who) => (bodyOf(listActions(who, t))?.items ?? []) as any[];
    const forR2 = items('r2');
    const move = forR2.find((i) => i.action_id === MOVE.id);
    expect(move, 'R2 sees the MOVE_STAGE row').toMatchObject({
      action_id: MOVE.id, type: 'MOVE_STAGE', status: 'PENDING_APPROVAL', params: MOVE.params, candidate_id: C.screen, candidate_name: NAME.screen,
      source: { kind: 'BATSI' }, proposed_by_me: false,
    });
    expect(typeof move.created_at === 'string' && typeof move.expires_at === 'string', 'created_at and expires_at').toBe(true);
    const add = forR2.find((i) => i.action_id === ADD.id);
    expect(add, 'the ADD_CANDIDATE row').toMatchObject({ type: 'ADD_CANDIDATE', candidate_name: 'Lindiwe Nkosi', proposed_by_me: false });
    expect(add.candidate_id, 'ADD_CANDIDATE has no candidate_id (R-2)').toBeUndefined();
    const ran = forR2.find((i) => i.action_id === OFFER().id);
    expect(ran, 'a run row shows its result').toMatchObject({ status: 'APPROVED', run_status: 'RAN', result_ref: { kind: 'OFFER' } });
    for (const i of forR2) {
      expect('title' in i || 'body' in i, `${i.action_id}: no title and no body (sentences come from REC-UI-05 step B)`).toBe(false);
    }
    expect(items('r1').find((i) => i.action_id === MOVE.id)?.proposed_by_me, 'R1 (who asked): proposed_by_me true').toBe(true);
    const doc = forR2.find((i) => i.action_id === 'act-rec10-doc-0001');
    const today = JSON.parse(readFileSync(join(here, 'support', 'rec-10', 'baseline-52cd5b5.json'), 'utf8')).acceptDocumentKeys as string[];
    expect(sorted(Object.keys(doc ?? {})), 'an Accept document row answers exactly today\'s keys').toEqual(sorted(today));
    expect(doc, 'and today\'s values').toMatchObject({ type: 'ACCEPT_DOCUMENT', document_id: 'dd000000-0002-4d7e-9a11-aaaaaaaa0002', employee_name: 'Nomsa Dlamini', proposed_by: { kind: 'AGENT', id: 'default' } });
  });

  // ---------------------------------------------------------------------------------------------- AC-11

  test('AC-11 Terraform: the run role holds only what the cores need, the approve role gains one invoke, the chat role gains reads only', async ({}, testInfo) => {
    once(testInfo);
    const fn = lambdaNamed('runApprovedAction');
    const role = roleOf(fn);
    expect(role, 'runApprovedAction runs as aws_iam_role.run_approved_action (T4)').toBe('run_approved_action');
    expect(fn.labels[1], 'aws_lambda_function.run_approved_action (T4)').toBe('run_approved_action');
    const env = settingsOf(fn);
    for (const k of ['PENDING_ACTIONS_TABLE', 'STATE_TABLE_NAME', 'CONFIG_TABLE_NAME', 'ROLES_TABLE_NAME', 'IDEMPOTENCY_TABLE_NAME', 'TENANTS_TABLE', 'EVENTBRIDGE_BUS_NAME']) {
      expect(env.has(k), `runApprovedAction has the setting ${k}`).toBe(true);
    }
    const approveFn = lambdaNamed('approveAgentAction');
    expect(settingsOf(approveFn).get('RUN_FUNCTION_NAME') ?? '', 'approveAgentAction names the run function in RUN_FUNCTION_NAME').toMatch(/run_approved_action/);
    const seconds = (b: typeof fn) => Number(attributes(b.body).get('timeout') ?? '3');
    expect(seconds(fn), 'the run times out before the approve does (T6)').toBeLessThan(seconds(approveFn));

    const TABLES = { pending: /pending_actions|naleko-pending-actions/, state: /talent-flow-state/, config: /talent-flow-config/, roles: /talent-flow-roles/, idem: /talent-flow-idempotency-keys/, tenants: /tenants/ };
    const allowedRun: Record<string, RegExp[]> = {
      'dynamodb:GetItem': [TABLES.pending, TABLES.state, TABLES.config, TABLES.roles, TABLES.idem, TABLES.tenants],
      'dynamodb:Query': [TABLES.state, TABLES.config, TABLES.roles],
      'dynamodb:PutItem': [TABLES.state, TABLES.idem],
      'dynamodb:UpdateItem': [TABLES.state, TABLES.idem],
      'dynamodb:ConditionCheckItem': [TABLES.state],
      'events:PutEvents': [/talent_flow|talent-flow/],
      'kms:Decrypt': [/talent_flow|talent-flow|kms_pii|pii/], 'kms:DescribeKey': [/talent_flow|talent-flow|kms_pii|pii/], 'kms:GenerateDataKey': [/talent_flow|talent-flow/],
    };
    const runActions = expectOnly(role, 'run_approved_action', (a, res) => {
      const c = common('runApprovedAction', a, res);
      if (c !== undefined) return c;
      const ok = allowedRun[a];
      if (!ok) return `${a} is not an action the four cores need`;
      return res.every((r) => ok.some((re) => re.test(r))) ? null : `${a} only on the tables the cores use`;
    });
    expect(runActions, 'it reads the proposal').toContain('dynamodb:GetItem');
    const pendingWrites = grants(role).statements.filter((s) => list(s.Resource).some((r) => TABLES.pending.test(r)) && list(s.Action).some((a) => a !== 'dynamodb:GetItem'));
    expect(pendingWrites, 'runApprovedAction gets no write on naleko-pending-actions').toEqual([]);

    const policy = (name: string) => resources('aws_iam_role_policy').filter((b) => b.labels[1] === name);
    expect(policy('approve_agent_action_rec10').length, 'one new policy on the approve role (T4)').toBe(1);
    expect(attributes(policy('approve_agent_action_rec10')[0]!.body).get('role'), 'on aws_iam_role.approve_agent_action').toMatch(/^aws_iam_role\.approve_agent_action\.(name|id)$/);
    const approveStmts = grants('approve_agent_action').policies.filter((p) => p.labels[1] === 'approve_agent_action_rec10');
    expect(approveStmts.length, 'the new approve policy is found among the role\'s').toBe(1);
    const invoke = stripComments(approveStmts[0]!.body).replace(/\s+/g, '');
    expect([...new Set(invoke.match(/"[a-z0-9-]+:[A-Za-z*]+"/g) ?? [])], 'it holds only lambda:InvokeFunction').toEqual(['"lambda:InvokeFunction"']);
    expect(invoke, 'and no "*"').not.toMatch(/"\*"|:\*"/);
    expect(invoke, 'on runApprovedAction only').toMatch(/aws_lambda_function\.run_approved_action\.arn/);

    const base = JSON.parse(readFileSync(join(here, 'support', 'rec-10', 'baseline-52cd5b5.json'), 'utf8')) as { approvePolicies: Record<string, string> };
    const nowApprove = Object.fromEntries(grants('approve_agent_action').policies.filter((p) => p.labels[1] !== 'approve_agent_action_rec10')
      .map((p) => [p.labels[1]!, createHash('sha256').update(stripComments(p.raw).replace(/\s+/g, '')).digest('hex')]));
    expect(nowApprove, 'approveAgentAction\'s existing policies are unchanged, byte for byte (squashed)').toEqual(base.approvePolicies);

    expect(policy('naleko_ai_chat_rec10').length, 'one new policy on the chat role (T4)').toBe(1);
    const chatRole = roleOf(lambdaNamed('nalekoAiChat'));
    const chatNew = grants(chatRole).policies.filter((p) => p.labels[1] === 'naleko_ai_chat_rec10');
    expect(chatNew.length, 'the new chat policy is on nalekoAiChat\'s role').toBe(1);
    const READS = new Set(['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:BatchGetItem', 'kms:Decrypt', 'kms:DescribeKey']);
    const chatText = stripComments(chatNew[0]!.body);
    for (const a of chatText.match(/"[a-z0-9-]+:[A-Za-z*]+"/g) ?? []) expect(READS.has(a.replace(/"/g, '')), `nalekoAiChat's new policy: ${a} is a read`).toBe(true);
    expect(chatText, 'no "*" in the new chat policy').not.toMatch(/"\*"|:\*"/);
    expect(grants(chatRole).policies.map((p) => stripComments(p.body)).join('\n'), 'the chat role gets no Cognito action: list_roles and list_candidates read tables only').not.toMatch(/"cognito-idp:/);

    // The same three policies as the older locks read them (support/rec-10/grants.ts): every line passes REC-10's rule.
    const lines = policyLines();
    for (const k of REC10_KEYS) expect(isRec10Policy(k, lines[k]?.pairs), `${k}: every line is one REC-10 may hold (${(lines[k]?.pairs ?? []).filter((l: string) => !isRec10Grant(l, k)).join('; ')})`).toBe(true);
    const kms = stripComments(readFileSync(join(REPO, 'infra', 'kms.tf'), 'utf8'));
    expect(kms.split('\n').filter((l) => l.trim().replace(/,$/, '') === REC10_KMS_READER).length, 'the run role is once on the PII key\'s read list (it reads the proposal and company rows)').toBe(1);
    const rec10 = [fn.raw, policy('approve_agent_action_rec10')[0]!.raw, policy('naleko_ai_chat_rec10')[0]!.raw, ...grants(role).policies.map((p) => p.raw)].join('\n');
    expect(stripComments(rec10).match(/"(dynamodb|kms|lambda|events|s3):\*"/g) ?? [], 'no wildcard action').toEqual([]);
    const everywhere = [...tfFiles(), ...tfFiles(join(REPO, 'talent-flow-infra'))];
    const routes = blocks(everywhere, 'resource').filter((b) => b.labels[0] === 'aws_apigatewayv2_route' || b.labels[0] === 'aws_apigatewayv2_integration' || b.labels[0] === 'aws_lambda_permission');
    expect(routes.filter((b) => /run_approved_action|runApprovedAction/.test(b.body)).map((b) => b.labels[1]), 'no route, integration or permission reaches runApprovedAction').toEqual([]);
    const rules = blocks(everywhere, 'resource').filter((b) => b.labels[0] === 'aws_cloudwatch_event_rule' || b.labels[0] === 'aws_cloudwatch_event_target' || b.labels[0] === 'aws_lambda_event_source_mapping');
    expect(rules.filter((b) => /run_approved_action|runApprovedAction|proposal\.approved/.test(b.body)).map((b) => b.labels[1]), 'no EventBridge rule or event source for REC-10').toEqual([]);
    expect(blocks(everywhere, 'resource').filter((b) => b.labels[0] === 'aws_dynamodb_table_item').map((b) => b.labels[1]), 'no aws_dynamodb_table_item').toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------ AC-12 on pepla-dev

test.describe('REC-10 · On pepla-dev', () => {
  test('AC-12 The Recruiter robot approves a seeded MOVE_STAGE: RAN, one stage on, the robot in the history; its own row is 403 @pepla-dev', async ({ page }, testInfo) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers every rule above.');
    test.setTimeout(4 * 60_000);
    const devIds = JSON.parse(readFileSync(join(here, 'support', 'rec-10', 'dev-ids.json'), 'utf8')) as Record<string, Record<string, string>>;
    const mine = devIds[testInfo.project.name === 'desktop-1280' ? 'desktop' : 'phone']!;
    expect(mine, `the seed rows for ${testInfo.project.name} (support/rec-10/dev-ids.json)`).toBeTruthy();
    const env = (k: string) => process.env[k] ?? '';
    const { devEnv } = await import('./support/ten-02/dev');
    const { region, clientId } = devEnv();
    const agent = env('E2E_AGENT_API_URL').replace(/\/+$/, '');
    expect(agent, 'the agent API address is set (E2E_AGENT_API_URL)').toMatch(/^https:\/\//);
    const oldEnv = join(REPO, 'hr-portal', 'src', 'environments', 'environment.ts');
    const tfApi = (/talentFlow\s*:\s*\{[^}]*?apiUrl\s*:\s*['"`]([^'"`]+)['"`]/s.exec(existsSync(oldEnv) ? readFileSync(oldEnv, 'utf8') : '')?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
    expect(tfApi, 'the TalentFlow API address is written for pepla-dev').toMatch(/^https:\/\//);
    const signIn = async (p: string) => {
      expect(env(`${p}_EMAIL`) && env(`${p}_PASSWORD`), `the ${p} test login is set`).toBeTruthy();
      const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
        data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: env(`${p}_EMAIL`), PASSWORD: env(`${p}_PASSWORD`) } }),
      });
      expect(r.status(), `${p} signs in at Cognito`).toBe(200);
      return ((await r.json()) as any).AuthenticationResult.IdToken as string;
    };
    const personOf = (token: string) => { const c = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')); return String(c.user_id ?? c.sub); };
    const ask = (base: string, token: string, method: string, path: string) =>
      page.request.fetch(`${base}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, failOnStatusCode: false });
    const hr = await signIn('E2E_HR');
    const robot = personOf(hr);

    // The seeded rows are in the Recruiter's list: one asked for by a seed person, one by the robot itself.
    const listed = await ask(agent, hr, 'GET', '/agent/v1/actions');
    expect(listed.status(), 'the robot lists the proposals').toBe(200);
    const items = ((await listed.json()) as any).items as any[];
    const seeded = items.find((i) => i.action_id === mine['action']);
    const own = items.find((i) => i.action_id === mine['ownAction']);
    expect(seeded, `the seeded MOVE_STAGE ${mine['action']} is listed (scripts/ci/seed-dev.py writes it)`).toMatchObject({ type: 'MOVE_STAGE', status: 'PENDING_APPROVAL', candidate_id: mine['candidate'], proposed_by_me: false });
    expect(own, `the robot's own row ${mine['ownAction']} is listed as its own (the seed uses the robot's person id)`).toMatchObject({ proposed_by_me: true });

    // Its own row: 403, unchanged.
    const self = await ask(agent, hr, 'POST', `/agent/v1/actions/${mine['ownAction']}/approve`);
    expect(self.status(), 'approving its own row: 403').toBe(403);
    const after = ((await (await ask(agent, hr, 'GET', '/agent/v1/actions')).json()) as any).items.find((i: any) => i.action_id === mine['ownAction']);
    expect(after?.status, 'and that row still waits').toBe('PENDING_APPROVAL');

    // Another company's approve of A's row: 404. A login of another company with Recruitment on exists on pepla-dev: E2E_HR_B
    // (the walk company's HR, TEN-04), so this line is judged here as well as in the Lambda tests.
    const b = await signIn('E2E_HR_B');
    const byB = await ask(agent, b, 'POST', `/agent/v1/actions/${mine['action']}/approve`);
    expect(byB.status(), 'another company\'s approve of company A\'s row: 404').toBe(404);

    // The robot approves the seeded row: it runs, as the robot.
    const approved = await ask(agent, hr, 'POST', `/agent/v1/actions/${mine['action']}/approve`);
    expect(approved.status(), 'the robot approves').toBe(200);
    expect(await approved.json(), 'and it ran').toMatchObject({ status: 'APPROVED', action_id: mine['action'], run_status: 'RAN' });
    const cand = await ask(tfApi, hr, 'GET', `/v1/candidates/${mine['candidate']}`);
    expect(cand.status(), 'the candidate is read').toBe(200);
    const c = (await cand.json()) as any;
    expect((c.candidate ?? c).currentStage, 'one stage on: Interview').toBe('INTERVIEW');
    const ev = await ask(tfApi, hr, 'GET', `/v1/candidates/${mine['candidate']}/events`);
    expect(ev.status(), 'the history is read').toBe(200);
    const raw = JSON.stringify(await ev.json());
    expect(raw, 'the history holds the move to Interview').toMatch(/INTERVIEW/);
    expect(raw, 'with the robot\'s person id').toContain(robot);
    const again = await ask(agent, hr, 'POST', `/agent/v1/actions/${mine['action']}/approve`);
    expect(again.status(), 'a second approve: 409').toBe(409);
  });

  test('AC-12 The pepla-dev seed writes the rows the test above reads, one set per width (text)', async ({}, testInfo) => {
    once(testInfo);
    const devIds = JSON.parse(readFileSync(join(here, 'support', 'rec-10', 'dev-ids.json'), 'utf8')) as Record<string, Record<string, string>>;
    const seed = text('scripts/ci/seed-dev.py');
    for (const width of ['desktop', 'phone']) {
      expect(devIds[width], `dev-ids.json has the ${width} rows`).toBeTruthy();
    }
    const fn = /def seed_rec10\([\s\S]*?(?=\ndef )/.exec(seed)?.[0] ?? '';
    expect(fn !== '', 'seed-dev.py has seed_rec10').toBe(true);
    expect(/seed_rec10\(ddb,/.test(seed.replace(fn, '')), 'and main() calls it').toBe(true);
    expect(fn.includes('support" / "rec-10" / "dev-ids.json"') || ['desktop', 'phone'].every((w) => ['candidate', 'action', 'ownAction'].every((k) => fn.includes(devIds[w]![k]!))), 'it reads the ids the test reads (support/rec-10/dev-ids.json)').toBe(true);
    expect(/naleko-pending-actions|PENDING_ACTIONS_TABLE/.test(fn), 'the rows go to naleko-pending-actions').toBe(true);
    expect(/"BATSI"/.test(fn) && /"MOVE_STAGE"/.test(fn) && /"PENDING_APPROVAL"/.test(fn), 'waiting MOVE_STAGE rows asked for by BATSI').toBe(true);
    expect(/"expected"\s*:\s*\{\s*"S"\s*:\s*"SCREENING"/.test(fn) && /"currentStage"\s*:\s*\{\s*"S"\s*:\s*"SCREENING"/.test(fn), 'the candidate in Screening, expected Screening').toBe(true);
    expect(/14\s*\*\s*(24\s*\*\s*)?(3600|86400|60\s*\*\s*60)|timedelta\(days=14\)/.test(fn), 'expiresAt 14 days out').toBe(true);
    expect(/seed_rec10\(ddb,\s*\w+,\s*user_sub\(cognito,\s*naleko,\s*"hr"\)\)/.test(seed), 'main() hands it the HR robot\'s person id').toBe(true);
    expect(/\(mine\["ownAction"\],\s*robot_person\)/.test(fn) && /"proposed_by_person"\s*:\s*\{\s*"S"\s*:\s*by\s*\}/.test(fn), 'the own row is asked for by the robot').toBe(true);
    expect(/\(mine\["action"\],\s*"person-seed-[\w-]+"\)/.test(fn), 'the other row by a seed person, not the robot').toBe(true);
  });
});
