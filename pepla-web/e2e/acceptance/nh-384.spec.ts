import { nh463Landing, nh463MoveProblems } from './support/nh-463/older'; // child lock nh-463.1
import { nh472Landing, nh472MoveProblems } from './support/nh-472/older'; // child lock nh-472.1
import { nh466Landing, nh466MoveProblems } from './support/nh-466/older'; // child lock nh-466.1
import { nh527Landing, nh527MoveProblems } from './support/nh-527/older'; // child lock nh-527.1
import { nh545Landing, nh545MoveProblems } from './support/nh-545/older'; // child lock nh-545.1
import { nh465Landing, nh465MoveProblems } from './support/nh-465/older'; // child lock nh-465.1
import { nh505Landing, nh505MoveProblems } from './support/nh-505/older'; // child lock nh-505.1
import { nh470Landing, nh470MoveProblems } from './support/nh-470/older'; // child lock nh-470.1
import { nh469Landing, nh469MoveProblems } from './support/nh-469/older'; // child lock nh-469.1
import { nh462Landing, nh462MoveProblems } from './support/nh-462/older'; // child lock nh-462.1
import { nh461Landing, nh461MoveProblems } from './support/nh-461/older'; // child lock nh-461.1
import { nh528Landing, nh528MoveProblems } from './support/nh-528/older'; // child lock nh-528.1
import { nh460Landing, nh460MoveProblems } from './support/nh-460-older/older'; // child lock nh-460.1
import { nh458Landing, nh458MoveProblems } from './support/nh-458/older'; // child lock nh-458.1
import { execFileSync } from 'node:child_process';
import { nh395Landing, nh395MoveProblems } from './support/nh-395/permission-line'; // child lock nh-395.1
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { WHO, eventOf, runHandler } from './support/ask-rec-02/harness';
import { fileOf } from './support/rec-04/world';
import { ROOT, baseCommit } from './support/rec-06.2/terraform';
import { nh433Landing, nh433MoveProblems } from './support/nh-433-older/permission-line'; // child lock nh-384.13
import { hasPeopleMirror, nh366MoveProblems } from './support/nh-366-fix/people-mirror-only'; // child lock nh-384.1
import { hasPeopleLink, nh368MoveProblems } from './support/nh-368/permission-line'; // child lock nh-384.2
import { hasPeopleList, nh369MoveProblems } from './support/nh-369/permission-line'; // child lock nh-384.3
import { nh388Landing, nh388MoveProblems } from './support/nh-388/permission-line'; // child lock nh-384.4
import { nh370Landing, nh370MoveProblems } from './support/nh-370/permission-line'; // child lock nh-384.5
import { nh371Landing, nh371MoveProblems } from './support/nh-371/permission-line'; // child lock nh-384.6
import { nh390Landing, nh390MoveProblems } from './support/nh-390/permission-line'; // child lock of nh-390 (NH-390 step A)
import { nh406Landing, nh406MoveProblems } from './support/nh-406/permission-line'; // child lock of nh-406
import { nh372Landing, nh372MoveProblems } from './support/nh-372/permission-line'; // child lock nh-384.8
import { nh380Landing, nh380MoveProblems } from './support/nh-380/permission-line'; // child lock nh-384.17
import { nh371DailyLanding, nh371DailyMoveProblems } from './support/nh-371-daily/permission-line'; // child lock nh-384.9
import { nh373Landing, nh373MoveProblems } from './support/nh-373/permission-line'; // child lock nh-384.10
import { nh306Landing, nh306MoveProblems } from './support/nh-306/permission-line'; // NH-384.11
import { nh391Landing, nh391MoveProblems } from './support/nh-391/permission-line'; // child lock nh-391.1
import { nh393Landing, nh393MoveProblems } from './support/nh-393/permission-line'; // child lock nh-393.1
import { nh397Landing, nh397MoveProblems } from './support/nh-397/permission-line'; // child lock nh-397.1
import { nh394Landing, nh394MoveProblems } from './support/nh-394-older/permission-line'; // child lock nh-394.1
import { nh396CapLanding, nh396CapMoveProblems } from './support/nh-396-cap-older/permission-line'; // child lock nh-396-cap.1
import { nh396Landing, nh396MoveProblems } from './support/nh-396-older/permission-line'; // child lock nh-396.1
import { nh373MailLanding, nh373MailMoveProblems } from './support/nh-373-mail-older/permission-line'; // child lock nh-373-mail.1
import { nh376Landing, nh376MoveProblems } from './support/nh-376-older/permission-line'; // child lock nh-376.1
import { nh375Landing, nh375MoveProblems } from './support/nh-375-older/permission-line'; // child lock nh-375.1
import { nh321Landing, nh321MoveProblems } from './support/nh-321-older/permission-line'; // child lock nh-321.1
import { nh374Landing, nh374MoveProblems } from './support/nh-374-older/permission-line'; // child lock nh-374.1
import { nh435Landing, nh435MoveProblems } from './support/nh-435/permission-line'; // child lock nh-384.15
import { nh379Landing, nh379MoveProblems } from './support/nh-379-older/permission-line'; // child lock nh-384.19
import { nh423Landing, nh423MoveProblems } from './support/nh-423/permission-line'; // child lock nh-384.16
import { nh441Landing, nh441MoveProblems } from './support/nh-441-older/permission-line'; // child lock nh-384.18
import { nh403Landing, nh403MoveProblems } from './support/nh-403-older/permission-line'; // child lock nh-403.1
import { nh436aLanding, nh436aMoveProblems } from './support/nh-436-older/permission-line'; // child lock nh-384.14
import { nh449LinkLanding, nh449LinkMoveProblems } from './support/nh-449-link-older/permission-line'; // child lock nh-384.20
import { nh344Landing, nh344MoveProblems } from './support/nh-344/permission-line'; // child lock nh-384.22
import {
  A, B, CUT_KEYS, EXPECTED, M, N, PLANTED, PM, SEVEN, A_CANDS, activeVersion, awsCallList, bodyOf, keysAnywhere, recordAs, statusOf, viewRows,
  withDeciders, withNewDeciderVersion, withSaga, withoutCut, world, type Run, type Tables,
} from './support/nh-384/world';

/**
 * NH-384 · Record: a hiring manager who may not decide gets no Strong no count, no "who decided", no reason, no panel result and no score
 * (GET /v1/candidates/{id}, lambda getCandidate; red). Lock acceptance-lock/nh-384: AC-1 to AC-11 of /mnt/project-files/onboarding-cards/specs/NH-384.md
 * (spec check passed in two rounds, 11 Dec 2026). Where the spec is silent, cards/nh-384.md says what these tests take (T-384.1 up).
 *
 * Every test runs the real getCandidate handler in a fresh Node process against ASK-REC-02's fake AWS over NH-363's world (support/nh-384/world.ts
 * adds this card's candidates), at REC-15's fixed clock. Nothing here calls AWS, Bedrock or any AI service. Nothing has a screen width, so every
 * test runs once (desktop-1280, no-backend run). No pepla-dev test (D-384.7).
 *
 * Callers: Rc = a Recruiter of A; M = hmA, a hiring manager only (the hiring manager of every A candidate); MB = B's hiring manager;
 * PM = a panel member of K1 and K2. M may decide K2, KH1, KN1 (SENIOR and MID: HR_OR_HM) and may not decide K1, KH2, KN2 (JUNIOR: HR_ONLY).
 *
 * Child lock nh-255.2 (same commit), two lines of nh-255.spec.ts: the AC-5 line that expects the hiring manager to get decided_by and reason_code
 * in a world where the company's decider is HR_ONLY at every level (D-384.6; the title of that test still names the hiring manager, read it as
 * one who may decide), and AC-7's change-scope exemption for a change that carries this file (found by running nh-255 on the throwaway build).
 *
 * Planned green before the build (guards against cutting too much): AC-2, AC-3, AC-4, AC-8's A half, AC-9, AC-10, AC-11. Every other test fails
 * on develop, where M gets every field of every candidate.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const Rc = WHO.r1;

function ok(r: Run, how: string): any {
  expect(r.error, `${how}: the handler does not throw (${r.error?.name}: ${r.error?.message})`).toBeUndefined();
  expect(statusOf(r), `${how}: 200 (${String(r.response?.body ?? '').slice(0, 200)})`).toBe(200);
  return bodyOf(r) ?? {};
}
const rec = (k: string) => (who: string) => EXPECTED.bodies[`main:${who}:${k}`] as Record<string, any>;
/** A short label of a candidate for messages. */
const NAME: Record<string, string> = { [N.k1]: 'K1 (Interview, HR_ONLY)', [N.k2]: 'K2 (Interview, HR_OR_HM)', [N.kh1]: 'KH1 (Hired, HR_OR_HM)', [N.kh2]: 'KH2 (Hired, HR_ONLY)', [N.kn1]: 'KN1 (Not hired, HR_OR_HM)', [N.kn2]: 'KN2 (Not hired, HR_ONLY)', [N.ka1]: 'KA1', [N.ka2]: 'KA2', [N.kb]: 'KB (company B)' };
/** A soft check that none of the planted values is in a text; on failure it prints only the text around the hit. */
function noPlanted(text: string, how: string): void {
  for (const v of [PLANTED.decidedBy, PLANTED.reasonCode, PLANTED.result, String(PLANTED.score)]) {
    const at = text.indexOf(v);
    expect.soft(at, `${how}: "${v}" is nowhere in the answer${at >= 0 ? ` (…${text.slice(Math.max(0, at - 80), at + 80)}…)` : ''}`).toBe(-1);
  }
}
/** The answer has none of the five cut keys at any depth, none of their planted values, and still has the two stage fields as stored. */
function isCut(body: Record<string, any>, how: string): void {
  const keys = keysAnywhere(body);
  for (const k of CUT_KEYS) expect.soft(keys.has(k), `${how}: no ${k} key at any depth`).toBe(false);
  noPlanted(JSON.stringify(body), how);
  expect.soft([body['stage_before_not_hired'], body['legacy_stage']], `${how}: the two stage fields are as stored`).toEqual(['INTERVIEW', 'PANEL_INTERVIEW']);
}
/** The answer has all seven as stored. */
function isKept(body: Record<string, any>, how: string): void {
  expect.soft(
    [body['strong_no_count'], body['reason_code'], body['decided_by'], body['evaluationResult'], body['finalScore'], body['stage_before_not_hired'], body['legacy_stage']],
    `${how}: all seven as stored`,
  ).toEqual([PLANTED.count, PLANTED.reasonCode, PLANTED.decidedBy, PLANTED.result, PLANTED.score, 'INTERVIEW', 'PANEL_INTERVIEW']);
}
const seven = (body: Record<string, any>) => SEVEN.filter((k) => k in body);

test.describe('NH-384 · the record gives a hiring manager who may not decide no vote count, no decider, no reason, no result and no score', () => {
  // ---------------------------------------------------------------- AC-1

  test('AC-1 Cut for a non-decider: M opens K1 (HR_ONLY) and gets none of the five at any depth, none of their values anywhere, can_decide false, the two stage fields as stored, and everything else exactly as a deciding manager would', async ({}, ti) => {
    once(ti.project.name);
    const t = world();
    // Positive controls: develop's answer to M (recorded) and the Recruiter's both carry all seven, so the cut is the only difference.
    isKept(rec(N.k1)('M'), 'positive control: develop gives M all seven on K1');
    isKept(ok(recordAs(Rc, N.k1, t), 'Rc opens K1'), 'positive control: the Recruiter has all seven on K1');
    const body = ok(recordAs(M.hm, N.k1, t), 'M opens K1');
    isCut(body, 'M on K1');
    expect.soft(body['can_decide'], 'M on K1: can_decide is false').toBe(false);
    expect.soft(body, 'M on K1: every other key and value equals the answer a deciding manager gets for the same shape (develop\'s, five keys taken out)').toEqual(withoutCut(rec(N.k1)('M')));
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 Kept for a decider: M opens K2 (HR_OR_HM) and gets all seven as stored, the whole answer equal to develop\'s', async ({}, ti) => {
    once(ti.project.name);
    const body = ok(recordAs(M.hm, N.k2, world()), 'M opens K2');
    isKept(body, 'M on K2');
    expect.soft(typeof body['strong_no_count'], 'strong_no_count is a number').toBe('number');
    expect.soft(body, 'M on K2: the whole answer equals develop\'s (deep equal)').toEqual(rec(N.k2)('M'));
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 Recruiter unchanged: the Recruiter\'s answer for every candidate (K1, K2, Hired, Not hired, no stored fields) equals develop\'s, all seven present where stored', async ({}, ti) => {
    once(ti.project.name);
    expect(EXPECTED.recorded_on, 'the expected answers were recorded on develop 02089c3').toBe('02089c3');
    const t = world();
    for (const k of A_CANDS) {
      const body = ok(recordAs(Rc, k, t), `Rc opens ${NAME[k]}`);
      expect.soft(body, `Rc on ${NAME[k]}: deep equal to develop's answer`).toEqual(rec(k)('R'));
      if (k !== N.ka1 && k !== N.ka2) isKept(body, `Rc on ${NAME[k]}`);
    }
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 Panel unchanged: a panel member of K1 and of K2 gets none of the first five stored fields and evaluationResult and finalScore exactly as develop gives them', async ({}, ti) => {
    once(ti.project.name);
    const t = world();
    for (const k of [N.k1, N.k2]) {
      const body = ok(recordAs(PM, k, t), `the panel member opens ${NAME[k]}`);
      for (const key of ['strong_no_count', 'reason_code', 'decided_by', 'stage_before_not_hired', 'legacy_stage']) expect.soft(key in body, `panel on ${NAME[k]}: no ${key}`).toBe(false);
      // Child lock nh-384.12 (NH-385 D-385.3, Q-384.1 answered "hide"): a panel member gets neither evaluationResult nor finalScore; the rest is develop's.
      expect.soft(['evaluationResult', 'finalScore'].filter((x) => x in body), `panel on ${NAME[k]}: no evaluationResult and no finalScore (child lock nh-384.12)`).toEqual([]);
      expect.soft(body, `panel on ${NAME[k]}: the whole answer equals develop's without those two keys`).toEqual(withoutCut(rec(k)('PM')));
    }
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 The stage does not matter: Hired and Not hired follow the level\'s decider alone (kept at HR_OR_HM even when can_decide is false, cut at HR_ONLY)', async ({}, ti) => {
    once(ti.project.name);
    const t = world();
    for (const k of [N.kh1, N.kn1]) {
      const body = ok(recordAs(M.hm, k, t), `M opens ${NAME[k]}`);
      isKept(body, `M on ${NAME[k]}`);
      expect.soft(body, `M on ${NAME[k]}: equals develop's answer`).toEqual(rec(k)('M'));
    }
    expect.soft(bodyOf(recordAs(M.hm, N.kh1, t))?.can_decide, 'KH1: can_decide is false (Hired) while the five are kept').toBe(false);
    for (const k of [N.kh2, N.kn2]) {
      const body = ok(recordAs(M.hm, k, t), `M opens ${NAME[k]}`);
      isCut(body, `M on ${NAME[k]}`);
      expect.soft(body, `M on ${NAME[k]}: everything else equals develop's, five keys taken out`).toEqual(withoutCut(rec(k)('M')));
    }
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 Decider per candidate from that candidate\'s settings: flipped levels, a candidate locked to an older version either way, and for every open candidate the five are there exactly when the record\'s own can_decide is true', async ({}, ti) => {
    once(ti.project.name);
    const main = world();
    const flipped = withDeciders(main, A, { JUNIOR: 'HR_OR_HM', SENIOR: 'HR_ONLY' });
    const old = activeVersion(main, A, 'REJECTION_RULES');
    // K1 (JUNIOR) locked to the older version (HR_ONLY) while the active one now says JUNIOR HR_OR_HM; KH2 (JUNIOR) is not locked.
    const lockedK1 = withSaga(withNewDeciderVersion(main, A, { JUNIOR: 'HR_OR_HM' }), N.k1, { settingVersions: { REJECTION_RULES: old } });
    // K2 (SENIOR) locked to the older version (HR_OR_HM) while the active one now says SENIOR HR_ONLY; KN1 (SENIOR) is not locked.
    const lockedK2 = withSaga(withNewDeciderVersion(main, A, { SENIOR: 'HR_ONLY' }), N.k2, { settingVersions: { REJECTION_RULES: old } });
    // Closed candidates follow their own locked version too: KH2 (Hired, JUNIOR) locked to the older HR_ONLY while the active one says JUNIOR HR_OR_HM,
    // KN1 (Not hired, SENIOR) locked to the older HR_OR_HM while the active one says SENIOR HR_ONLY.
    const lockedClosed = withSaga(withSaga(withNewDeciderVersion(main, A, { JUNIOR: 'HR_OR_HM', SENIOR: 'HR_ONLY' }), N.kh2, { settingVersions: { REJECTION_RULES: old } }), N.kn1, { settingVersions: { REJECTION_RULES: old } });
    const has = (t: Tables, k: string) => {
      const body = ok(recordAs(M.hm, k, t), `M opens ${NAME[k]}`);
      const present = CUT_KEYS.every((key) => key in body);
      const none = CUT_KEYS.every((key) => !(key in body));
      expect.soft(present || none, `${NAME[k]}: the five are all there or all gone, never some`).toBe(true);
      return { present, can: body['can_decide'] as boolean };
    };
    for (const [label, t, want] of [
      ['flipped', flipped, { [N.k1]: true, [N.k2]: false, [N.kh2]: true, [N.kh1]: true, [N.kn1]: false, [N.kn2]: true }],
      ['K1 locked to HR_ONLY', lockedK1, { [N.k1]: false, [N.k2]: true, [N.kh2]: true, [N.kn2]: true, [N.kn1]: true }],
      ['K2 locked to HR_OR_HM', lockedK2, { [N.k2]: true, [N.k1]: false, [N.kn1]: false, [N.kh1]: true, [N.kn2]: false }],
      ['KH2 and KN1 locked', lockedClosed, { [N.kh2]: false, [N.kn1]: true, [N.kn2]: true, [N.kh1]: true, [N.k1]: true, [N.k2]: false }],
    ] as [string, Tables, Record<string, boolean>][]) {
      for (const [k, kept] of Object.entries(want)) expect.soft(has(t, k).present, `${label}: ${NAME[k]} ${kept ? 'keeps' : 'loses'} the five`).toBe(kept);
      // The record's own can_decide agrees for the open candidates.
      for (const k of [N.k1, N.k2]) {
        const r = has(t, k);
        expect.soft(r.present, `${label}: ${NAME[k]}: the five are there exactly when can_decide is true (${r.can})`).toBe(r.can === true);
      }
    }
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 Nothing in the request widens it: role, ownerId, can_decide, decider, canDecide and tenantId in the query and forged company headers give M the same answer as the plain call', async ({}, ti) => {
    once(ti.project.name);
    const t = world();
    const plainBody = ok(recordAs(M.hm, N.k1, t), 'M plain');
    isCut(plainBody, 'M plain on K1');
    const event = eventOf(M.hm, 'GET /v1/candidates/{id}', {
      path: { id: N.k1 },
      query: { role: 'TA', ownerId: WHO.r1.sub ?? 'x', can_decide: 'true', canDecide: 'true', decider: 'HR_OR_HM', tenantId: B, tenant_id: B },
    });
    event.headers = { ...(event.headers ?? {}), 'x-tenant-id': B, 'x-company-id': B, 'x-decider': 'HR_OR_HM', 'x-can-decide': 'true' };
    const forged = runHandler(fileOf('getCandidate'), event, { tables: t });
    const body = ok(forged, 'M forged');
    isCut(body, 'M forged on K1');
    expect.soft(body, 'the forged call gives exactly the plain call\'s answer').toEqual(plainBody);
    // And a forged call on a candidate M may decide still gives the plain K2 answer (nothing narrows it either).
    const e2 = eventOf(M.hm, 'GET /v1/candidates/{id}', { path: { id: N.k2 }, query: { can_decide: 'false', decider: 'HR_ONLY', tenantId: B } });
    const k2 = ok(runHandler(fileOf('getCandidate'), e2, { tables: t }), 'M forged on K2');
    expect.soft(k2, 'a forged call on K2 equals develop\'s answer').toEqual(rec(N.k2)('M'));
  });

  // ---------------------------------------------------------------- AC-8

  test('AC-8 Company walk: B\'s manager gets 404 on A\'s candidates; B\'s own candidate at HR_ONLY is cut while A\'s setting for the same level name is HR_OR_HM, and the other way round', async ({}, ti) => {
    once(ti.project.name);
    const t = world();
    for (const k of [N.k1, N.k2, N.kh1, N.kn2]) expect.soft(statusOf(recordAs(M.hmB, k, t)), `B's manager on A's ${NAME[k]}: 404 as today`).toBe(404);
    expect.soft(statusOf(recordAs(M.hm, N.kb, t)), 'A\'s manager on B\'s candidate: 404').toBe(404);
    // A's JUNIOR HR_OR_HM, B's JUNIOR HR_ONLY: B's manager is cut, A's manager (K1 JUNIOR) keeps.
    const aOpen = withDeciders(t, A, { JUNIOR: 'HR_OR_HM' });
    const cutB = ok(recordAs(M.hmB, N.kb, aOpen), 'B\'s manager opens KB (A: JUNIOR HR_OR_HM, B: JUNIOR HR_ONLY)');
    isCut(cutB, 'B\'s manager on KB');
    isKept(ok(recordAs(M.hm, N.k1, aOpen), 'A\'s manager opens K1 (A: JUNIOR HR_OR_HM)'), 'A\'s manager on K1 where A is HR_OR_HM');
    // A's JUNIOR HR_ONLY (as is), B's JUNIOR HR_OR_HM: B's manager keeps, A's manager (K1) is still cut.
    const bOpen = withDeciders(t, B, { JUNIOR: 'HR_OR_HM' });
    isKept(ok(recordAs(M.hmB, N.kb, bOpen), 'B\'s manager opens KB (B: JUNIOR HR_OR_HM)'), 'B\'s manager on KB where B is HR_OR_HM');
    isCut(ok(recordAs(M.hm, N.k1, bOpen), 'A\'s manager opens K1 (A: JUNIOR HR_ONLY)'), 'A\'s manager on K1 where B is HR_OR_HM');
  });

  // ---------------------------------------------------------------- AC-9

  test('AC-9 Absent stays absent: a candidate whose row has none of the seven gets no key for them (not null) for the Recruiter and for M, as today', async ({}, ti) => {
    once(ti.project.name);
    const t = world();
    for (const k of [N.ka1, N.ka2]) {
      for (const [name, who] of [['Rc', Rc], ['M', M.hm]] as const) {
        const body = ok(recordAs(who as any, k, t), `${name} opens ${NAME[k]}`);
        expect.soft(seven(body), `${name} on ${NAME[k]}: none of the seven keys, not even null`).toEqual([]);
        expect.soft(body, `${name} on ${NAME[k]}: equals develop's answer`).toEqual(EXPECTED.bodies[`main:${name === 'Rc' ? 'R' : 'M'}:${k}`]);
      }
    }
  });

  // ---------------------------------------------------------------- AC-10

  test('AC-10 No new AWS call and the view row: the AWS calls (service, operation, table; kind and count) equal develop\'s for R, M and the panel member, no model is called, a 200 writes exactly one view row, a 404 none, and the permission check passes with the same "functions read:" line as develop', async ({}, ti) => {
    once(ti.project.name);
    test.setTimeout(5 * 60_000);
    const t = world();
    for (const [name, who, ks] of [['R', Rc, A_CANDS], ['M', M.hm, A_CANDS], ['PM', PM, [N.k1, N.k2]]] as const) {
      for (const k of ks as string[]) {
        const r = recordAs(who as any, k, t);
        ok(r, `${name} ${NAME[k]}`);
        expect.soft(awsCallList(r), `${name} on ${NAME[k]}: the AWS calls equal develop's (a cut needs no new read)`).toEqual(EXPECTED.calls[`main:${name}:${k}`]);
        expect.soft(r.calls.filter((x: any) => /bedrock|anthropic|openai/i.test(`${x.service} ${x.host ?? ''}`)).length, `${name} on ${NAME[k]}: no model is called`).toBe(0);
        expect.soft(viewRows(r, k), `${name} on ${NAME[k]}: exactly one view row (REC-08)`).toBe(1);
      }
    }
    const refused = recordAs(M.hmB, N.k1, t);
    expect.soft([statusOf(refused), viewRows(refused, N.k1)], 'B\'s manager on A\'s K1: 404 and no view row').toEqual([404, 0]);
    // The permission check: it passes on this tree, and its "functions read:" line is the one the base commit (develop) prints.
    const run = (cwd: string, extra: string[] = []) => {
      try { return { status: 0, out: execFileSync('python3', [join(cwd, 'scripts', 'ci', 'check-permissions.py'), '--mode', 'enforce', ...extra], { cwd, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }) }; } catch (e) {
        const err = e as { status?: number; stdout?: string; stderr?: string };
        return { status: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
      }
    };
    const base = baseCommit();
    const mine = run(ROOT, ['--base-ref', base]);
    expect.soft(mine.status, `scripts/ci/check-permissions.py --mode enforce passes:\n${mine.out.slice(-1500)}`).toBe(0);
    expect.soft(mine.out.split('\n').filter((x) => /^(missing|key missing)\b/i.test(x.trim()) && /getCandidate/.test(x)), 'no missing or key-missing line for getCandidate').toEqual([]);
    const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '(no line)';
    const dir = mkdtempSync(join(tmpdir(), 'nh-384-base-'));
    try {
      execFileSync('git', ['worktree', 'add', '--detach', '--quiet', dir, base], { cwd: ROOT, stdio: 'pipe' });
      const was = run(dir, ['--base-ref', base]);
      // NH-384.1 (11 Dec 2026): on the pull request that brings NH-366's people mirror in (develop has no
      // lambda/shared/people-mirror.mjs, this tree has it), the line may move by exactly NH-366's four calls and nothing else.
      if (line(mine.out) !== line(was.out) && !hasPeopleMirror(ROOT, base) && hasPeopleMirror(ROOT, 'HEAD')) {
        expect.soft(nh366MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-366\'s people mirror').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && !hasPeopleLink(ROOT, base) && hasPeopleLink(ROOT, 'HEAD')) {
        // NH-384.2 (11 Dec 2026, NH-368): on the pull request that brings NH-368's sign-in link in, the line may move by exactly
        // cognitoPostAuth's three core-people calls and nothing else (support/nh-368/permission-line.ts).
        expect.soft(nh368MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-368\'s sign-in link').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && !hasPeopleList(ROOT, base) && hasPeopleList(ROOT, 'HEAD')) {
        // NH-384.3 (12 Dec 2026, NH-369): on the pull request that brings NH-369's People list in, the line may move by exactly
        // peopleList's one Query on by_company and nothing else (support/nh-369/permission-line.ts).
        expect.soft(nh369MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-369\'s People list').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh388Landing(ROOT, base)) {
        // NH-384.4 (12 Dec 2026, NH-388): on the pull request that brings NH-388's company card reads in (step A's GET /v1/company or
        // step B's lambda/shared/company.mjs), the line may move only by those reads, each allowed (support/nh-388/permission-line.ts).
        expect.soft(nh388MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-388\'s company card reads').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh390Landing(ROOT, base)) {
        // child lock of nh-390 (13 Dec 2026, NH-390): on the pull request that brings NH-390's createCompany Lambda in, the line may move by its calls
        // and redeemInvite's one Query on the company list, and nothing else (support/nh-390/permission-line.ts).
        expect.soft(nh390MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-390\'s createCompany').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh370Landing(ROOT, base)) {
        // NH-384.5 (13 Dec 2026, NH-370): on the pull request that brings NH-370's two record Lambdas in (personGet and
        // revealPersonField), the line may move by exactly their calls and nothing else (support/nh-370/permission-line.ts).
        expect.soft(nh370MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-370\'s record Lambdas').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh371Landing(ROOT, base)) {
        // NH-384.6 (13 Dec 2026, NH-371): on the pull request that brings NH-371's two edit Lambdas in (personUpdate and
        // personChangeJob), the line may move by exactly their two functions and the calls in them (support/nh-371/permission-line.ts).
        expect.soft(nh371MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-371\'s edit Lambdas').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh372Landing(ROOT, base)) {
        // NH-384.8 (13 Dec 2026, NH-372): on the pull request that brings NH-372's three My details Lambdas in (getMyDetails,
        // updateMyDetails and revealMyField), the line may move by exactly their calls and nothing else (support/nh-372/permission-line.ts).
        expect.soft(nh372MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-372\'s My details Lambdas').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh380Landing(ROOT, base)) {
        // child lock nh-384.17 (NH-380 step A): on the pull request that brings getMyTeam in, the line may move by exactly one function and
        // its calls, each allowed or could not judge, and nothing else (support/nh-380/permission-line.ts).
        expect.soft(nh380MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-380\'s getMyTeam').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh371DailyLanding(ROOT, base)) {
        // NH-384.9 (14 Dec 2026, NH-371 step B): on the pull request that brings peopleDaily in, the line may move by exactly one function,
        // its calls and the stream's two manager-name calls, and nothing else (support/nh-371-daily/permission-line.ts).
        expect.soft(nh371DailyMoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-371 step B').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh406Landing(ROOT, base)) {
        // child lock of nh-406 (14 Dec 2026, NH-406): on the pull request that makes adminCreateUser write the new sign-in's Member row, the line may
        // move by exactly its calls through membership.mjs and AdminDeleteUser, and nothing else (support/nh-406/permission-line.ts).
        expect.soft(nh406MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-406\'s adminCreateUser').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh391Landing(ROOT, base)) {
        // child lock nh-391.1 (14 Dec 2026, NH-391 step A): on the pull request that brings manageCompany in, the line may move by exactly
        // one function and its calls, and nothing else (support/nh-391/permission-line.ts).
        expect.soft(nh391MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-391\'s manageCompany').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh373Landing(ROOT, base)) {
        // NH-384.10 (14 Dec 2026, NH-373 step A): on the pull request that brings the five change-request Lambdas in, the line may move by exactly
        // five functions and their calls, and nothing else (support/nh-373/permission-line.ts).
        expect.soft(nh373MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-373 step A\'s request Lambdas').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh306Landing(ROOT, base)) {
        // NH-384.11 (16 Dec 2026, NH-306 step A): on the pull request that moves nalekoAiChat's onboarding code to lambda/shared/batsi-onboarding/,
        // the line may move only by the two chat programs' own lines and the moved Agent API key read (support/nh-306/permission-line.ts).
        expect.soft(nh306MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-306\'s move of the onboarding code').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh395Landing(ROOT, base)) {
        // child lock nh-395.1 (16 Dec 2026, NH-395 step A): on the pull request that brings the pause in, the line may move only by NH-395's
        // company-card reads, each allowed, and nothing else (support/nh-395/permission-line.ts).
        expect.soft(nh395MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-395\'s company-card reads').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh393Landing(ROOT, base)) {
        // child lock nh-393.1 (15 Dec 2026, NH-393 step A): on the pull request that brings companyLogo in, the line may move by exactly
        // one function and its calls, and nothing else (support/nh-393/permission-line.ts).
        expect.soft(nh393MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-393\'s companyLogo').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh373MailLanding(ROOT, base)) {
        // child lock nh-373-mail.1 (20 Dec 2026, NH-373 step B): on the pull request that brings sendPersonRequestEmail in, the line may move by
        // exactly one function and its calls, and nothing else (support/nh-373-mail-older/permission-line.ts).
        expect.soft(nh373MailMoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-373 step B\'s sendPersonRequestEmail').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh394Landing(ROOT, base)) {
        // child lock nh-394.1 (20 Dec 2026, NH-394 step A): on the pull request that brings companyReplyAddress in, the line may move by exactly
        // two functions and their calls, and nothing else (support/nh-394-older/permission-line.ts).
        expect.soft(nh394MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-394\'s two Lambdas').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh449LinkLanding(ROOT, base)) {
        // child lock nh-384.20 (27 Dec 2026, NH-449 step B): on the pull request that brings the by_work_email index in, the line may move by exactly
        // cognitoPostAuth's four calls, one allowed and three could not judge, and nothing else (support/nh-449-link-older/permission-line.ts).
        expect.soft(nh449LinkMoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-449 step B\'s sign-in link by work email').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh396CapLanding(ROOT, base)) {
        // child lock nh-396-cap.1 (20 Dec 2026, NH-396 step B): on the pull request that brings lambda/shared/invite-limit.mjs in, the line may
        // move only by the card read and the day's count in createEmployee and resendInvite (support/nh-396-cap-older/permission-line.ts).
        expect.soft(nh396CapMoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-396 step B\'s invitation count').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh396Landing(ROOT, base)) {
        // child lock nh-396.1 (21 Dec 2026, NH-396 step A): on the pull request that brings signUpStart in, the line may move by exactly three
        // functions and their nine declared unjudged calls, and nothing else (support/nh-396-older/permission-line.ts).
        expect.soft(nh396MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-396 step A\'s three Lambdas').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh397Landing(ROOT, base)) {
        // child lock nh-397.1 (18 Dec 2026, NH-397 step A): on the pull request that brings companySetUp in, the line may move by exactly
        // one function and its calls, and nothing else (support/nh-397/permission-line.ts).
        expect.soft(nh397MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-397\'s companySetUp').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh376Landing(ROOT, base)) {
        // child lock nh-376.1 (19 Dec 2026, NH-376 step A): on the pull request that brings personLeaving in, the line may move by exactly
        // two functions and their calls, and personChangeJob's manager-check line moving to lambda/shared (support/nh-376-older/permission-line.ts).
        expect.soft(nh376MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-376\'s two Lambdas').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh321Landing(ROOT, base)) {
        // child lock nh-321.1 (20 Dec 2026, NH-321 step A): on the pull request that brings candidateCv in, the line may move by exactly one
        // function and its calls plus recruitmentPrivacy's one removing_at UpdateItem, and nothing else (support/nh-321-older/permission-line.ts).
        expect.soft(nh321MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-321\'s candidateCv').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh375Landing(ROOT, base)) {
        // child lock nh-375.1 (19 Dec 2026, NH-375 step A): on the pull request that brings peopleUpload in, the line may move by exactly
        // two functions and their calls, and nothing else (support/nh-375-older/permission-line.ts).
        expect.soft(nh375MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-375\'s two Lambdas').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh374Landing(ROOT, base)) {
        // child lock nh-374.1 (19 Dec 2026, NH-374 step A): on the pull request that brings the bank hash module in, the line may move only by the
        // key reads and the guard's Query and GetItem in four existing Lambdas, and nothing else (support/nh-374-older/permission-line.ts).
        expect.soft(nh374MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-374\'s four Lambdas').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh433Landing(ROOT, base)) {
        // child lock nh-384.13 (22 Dec 2026, NH-433): on the pull request that makes adminUpdateUser load lambda/shared/last-hr.mjs, the line may
        // move by exactly the hr_staff list and the Member-row read, and nothing else (support/nh-433-older/permission-line.ts).
        expect.soft(nh433MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-433\'s last-HR count').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh435Landing(ROOT, base)) {
        // child lock nh-384.15 (22 Dec 2026, NH-435): on the pull request that brings the documents bucket's lifecycle configuration in, the line may move
        // by NH-435's changed calls in seven existing Lambdas, and nothing else (support/nh-435/permission-line.ts; exact lines in allow/nh-435.json).
        expect.soft(nh435MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-435\'s proof file changes').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh379Landing(ROOT, base)) {
        // child lock nh-384.19 (23 Dec 2026, NH-379 step A): on the pull request that brings readRequestProof in, the line may move by exactly one
        // function, its calls, its one Marketplace warning and its two dated exceptions, and nothing else (support/nh-379-older/permission-line.ts;
        // exact lines in allow/nh-379.json).
        expect.soft(nh379MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-379\'s proof reader').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh423Landing(ROOT, base)) {
        // child lock nh-384.16 (22 Dec 2026, NH-423): on the pull request that puts the key limit on peopleUploadSave's role, the line may move by
        // one "could not judge" (its GetItem, a condition the check does not understand) and nothing else (support/nh-423/permission-line.ts; exact line in allow/nh-423.json).
        expect.soft(nh423MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-423\'s key limit').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh441Landing(ROOT, base)) {
        // child lock nh-384.18 (23 Dec 2026, NH-441): on the pull request that brings signUpStart's read of the person check secret in, the line may
        // move by one call found and one "could not judge" (that GetSecretValue), and nothing else (support/nh-441-older/permission-line.ts; exact line in allow/nh-441.json).
        expect.soft(nh441MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-441\'s secret read').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh436aLanding(ROOT, base)) {
        // child lock nh-384.14 (25 Dec 2026, NH-436 step A): on the pull request that puts D-436.1's conditions on sendPersonRequestEmail's role, the
        // line may move by exactly two "could not judge" (its GetItem and UpdateItem, a condition the check does not understand) and nothing else
        // (support/nh-436-older/permission-line.ts; exact lines in allow/nh-436-a.json).
        expect.soft(nh436aMoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-436 step A\'s two conditions').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh458Landing(ROOT, base)) {
        // child lock nh-458.1 (27 Dec 2026, HD-01): on the pull request that brings the help desk's three functions in, the output may move only by
        // three functions, their calls and their "could not judge" lines (support/nh-458/older.ts; exact lines in allow/nh-458.json).
        expect.soft(nh458MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by the help desk\'s three functions').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh403Landing(ROOT, base)) {
        // child lock nh-403.1 (27 Dec 2026): on the pull request that lets two senders read the company's name, the lines may move by the three
        // declared "could not judge" lines, the two key lines that go away and new allowed calls, and nothing else (support/nh-403-older/permission-line.ts).
        expect.soft(nh403MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-403\'s two readers').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh344Landing(ROOT, base)) {
        // child lock nh-384.22 (27 Dec 2026, NH-344): on the pull request that brings manageDrafts' read of the reminder email switch in, the line
        // may move by one call found and one "could not judge" (that Query), and nothing else (support/nh-344/permission-line.ts; exact line in allow/nh-344.json).
        expect.soft(nh344MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by NH-344\'s switch read').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh460Landing(ROOT, base)) {
        // child lock nh-460.1 (29 Dec 2026, HD-03 step A): on the pull request that brings the help desk settings in, the output may move only by
        // helpDeskHr's eight "could not judge" lines and their calls (support/nh-460-older/older.ts; exact lines in allow/nh-460.json).
        expect.soft(nh460MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by the help desk settings').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh528Landing(ROOT, base)) {
        // child lock nh-528.1 (31 Dec 2026, PH-08): on the pull request that brings the iPhone alerts in, the output may move only by the one new function
        // sendPhoneAlert and its lines (support/nh-528/older.ts; exact lines in allow/nh-528.json).
        expect.soft(nh528MoveProblems(was.out, mine.out), 'the permission check moved only by the iPhone alerts').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh461Landing(ROOT, base)) {
        // child lock nh-461.1 (29 Dec 2026, HD-04): on the pull request that brings HR's articles, questions and links in, the output may move only by
        // helpDeskHr's own reads, lists and saves of help desk rows (support/nh-461/older.ts; exact lines in allow/nh-461.json).
        expect.soft(nh461MoveProblems(was.out, mine.out), 'the permission check moved only by HR\'s articles, questions and links').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh462Landing(ROOT, base)) {
        // child lock nh-462.1 (29 Dec 2026, HD-05): on the pull request that lets an employee find and read an answer, the output may move only by
        // helpDeskMe's own reads and lists and its one count (support/nh-462/older.ts; exact lines in allow/nh-462.json).
        expect.soft(nh462MoveProblems(was.out, mine.out), 'the permission check moved only by finding and reading an answer').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh527Landing(ROOT, base)) {
        // child lock nh-527.1 (31 Dec 2026, PH-07): on the pull request that brings myPhones in, the output may move only by one function, its two
        // calls and its four "could not judge" lines (support/nh-527/older.ts; exact lines in allow/nh-527.json).
        expect.soft(nh527MoveProblems(was.out, mine.out), 'the permission check moved only by the phones of signed-in people').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh545Landing(ROOT, base)) {
        // child lock nh-545.1 (1 Jan 2027): on the pull request that brings phoneHr in, the output may move only by one function, its calls and its own
        // "could not judge" lines (support/nh-545/older.ts; exact lines in allow/nh-545.json).
        expect.soft(nh545MoveProblems(was.out, mine.out), "the permission check moved only by the phone's read-only function").toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh466Landing(ROOT, base)) {
        // child lock nh-466.1 (29 Dec 2026, HD-09): on the pull request that lets HR answer questions, the output may move only by helpDeskHr's own
        // lists, reads and saves of questions (support/nh-466/older.ts; exact lines in allow/nh-466.json).
        expect.soft(nh466MoveProblems(was.out, mine.out), 'the permission check moved only by HR answering questions').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh465Landing(ROOT, base)) {
        // child lock nh-465.1 (29 Dec 2026, HD-08): on the pull request that lets an employee ask HR, the output may move only by helpDeskMe's own
        // lists and saves of questions (support/nh-465/older.ts; exact lines in allow/nh-465.json).
        expect.soft(nh465MoveProblems(was.out, mine.out), 'the permission check moved only by asking HR').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh463Landing(ROOT, base)) {
        // child lock nh-463.1 (30 Dec 2026, HD-06): on the pull request that brings HR's documents in, the output may move only by the three help desk
        // functions' reads and writes of their own rows, their files and the kept mark (support/nh-463/older.ts; exact lines in allow/nh-463.json).
        expect.soft(nh463MoveProblems(was.out, mine.out), 'the permission check moved only by HR\'s documents').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh469Landing(ROOT, base)) {
        // child lock nh-469.1 (29 Dec 2026, HD-12): on the pull request that lets topics be answered by named people, the output may move only by
        // helpDeskHr's six "could not judge" lines and their calls (support/nh-469/older.ts; exact lines in allow/nh-469.json).
        expect.soft(nh469MoveProblems(was.out, mine.out), 'the permission check equals develop\'s, moved only by the help desk\'s reads of people').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh470Landing(ROOT, base)) {
        // child lock nh-470.1 (29 Dec 2026, HD-13): on the pull request that brings the private people, opening and stand-ins, the output may move only
        // by helpDeskHr's eight "could not judge" lines and their calls (support/nh-470/older.ts; exact lines in allow/nh-470.json).
        expect.soft(nh470MoveProblems(was.out, mine.out), 'the permission check equals the start\'s, moved only by opening the help desk').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh505Landing(ROOT, base)) {
        // child lock nh-505.1 (1 Jan 2027): on the pull request that brings the daily limit on help desk files in, the output may move only by
        // helpDeskReader's one count (support/nh-505/older.ts; exact lines in allow/nh-505.json).
        expect.soft(nh505MoveProblems(was.out, mine.out), 'the permission check moved only by the day\'s count of files').toEqual([]);
      } else if (line(mine.out) !== line(was.out) && nh472Landing(ROOT, base)) {
        // child lock nh-472.1 (29 Dec 2026, HD-15 step A): on the pull request that takes back what a leaver had, the output may move only by the lines
        // of helpDeskHr's own help desk code (support/nh-472/older.ts; exact new lines in allow/nh-472.json).
        expect.soft(nh472MoveProblems(was.out, mine.out), 'the permission check moved only by the work for people who leave').toEqual([]);
      } else {
        expect.soft(line(mine.out), 'the "functions read:" line equals develop\'s (no new AWS call or read for the cut)').toEqual(line(was.out));
      }
    } finally {
      try { execFileSync('git', ['worktree', 'remove', '--force', dir], { cwd: ROOT, stdio: 'pipe' }); } catch { rmSync(dir, { recursive: true, force: true }); }
    }
  });

  // ---------------------------------------------------------------- AC-11

  test('AC-11 Code shape: getCandidate still calls RA.canDecide( with decider.decide and has no copy of the decider test (HR_OR_HM)', async ({}, ti) => {
    once(ti.project.name);
    const src = readFileSync(join(ROOT, 'lambda', 'getCandidate', 'index.js'), 'utf8');
    expect.soft(src, 'calls RA.canDecide( with decider.decide').toMatch(/\bRA\.canDecide\([^)]*\bdecider\.decide\b[^)]*\)/);
    expect.soft(src, 'no copy of the decider test (HR_OR_HM)').not.toContain('HR_OR_HM');
  });
});
