import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import type { Locator, Page } from '@playwright/test';
import { ON_DEV, avatarButton, expect, test } from './support/fixtures';
import { answerSchema, checker, readDoc, type Doc } from './support/rec-14/schema';
import { bodyOf, describe as say, statusOf } from './support/rec-04/world';
import { C } from './support/rec-04/callers';
import { lambdaNamed, policyLines, settingsOf } from './support/rec-04/iam';
import { baseCommit, changedFiles, filesAt, filesNow, policies, resources } from './support/nh-298/terraform';
import {
  A, H, HM_NAME, HM_OTHER, IV, LIST, N, ONE, P, TABLE, TECH, WHO, av, listRun, oneRun, poolAsked, withCandidate, withDecider, withNewVersion, world,
  type Run, type Tables,
} from './support/nh-302/world';
import { ABSENT, pageTest, sheetTest, type Deciders } from './support/nh-302/screens';
import { DEV_IDS, activeDecider, devName } from './support/nh-302/dev';
import type { SignInPage } from './support/fixtures';
import type { CognitoFake } from './support/cognito-fake';
import type { ModulesFake } from './support/mod-02/modules-fake';
import { WHO as PEOPLE, enter, iso, quiet, signInAs, type HireFake, type Who } from './support/rec-ui/harness';
import { personHeader, type RecordFake } from './support/rec-ui-02/record';
import type { EventsFake } from './support/rec-ui-02/notes';
import { canOf, interviewsDrawn, iv, person, voted, type InterviewsFake, type Iv } from './support/int-ui/interviews';
import type { ScheduleFake } from './support/int-ui/schedule';
import type { CloseFake } from './support/int-ui/close';
import {
  DECISIONS, FW, captureButton, dangerOf, fillSheet, heldIn, isPhone, main, notesBox, picker, sheetOf, submitOf, cancelOf, type Snapshot, type VoteFake,
} from './support/rec-ui-03/capture';
import { OW, P as PANEL, type OwnFake, type OwnIv, type Requests } from './support/rec-ui-03/own';
import { devEnv } from './support/ten-02/dev';

/**
 * NH-302 step A · The decider line "Scores are advice. {name} decides." on HR's capture sheet and on the panel member's own page, plus
 * F-4 (a bad interview id is a 404, the API file's nullable fields), F-5 (a vote answered 409 ALREADY_SCORED reads the interview once more)
 * and the guard tests C06, C07, K08, K09. Jira NH-302 (red). Spec: /mnt/project-files/onboarding-cards/specs/NH-302.md (spec check passed in
 * two rounds), rules A1 to A6, AC-1 to AC-10, decisions D-302.1 to D-302.15. Where the spec is silent, cards/nh-302.md says what these tests
 * take (T-302.1 up).
 *
 * Locks: acceptance-lock/nh-302 (this file, support/nh-302/, the seed rows, cards/nh-302.md), and the child locks on the same one commit:
 * nh-302.1 (the two new submitVote lines left out of the older permission checks), rec-ui-03.5 (step 3's key list and "no new grant",
 * step 4's ALREADY_SCORED row and "one read per opening") and rec-15d.6 (step D's list keys).
 *
 * Server tests (AC-1, AC-2, AC-3, AC-6) run the real scheduleInterview and submitVote handlers, each call a fresh Node process, against
 * REC-14's fake AWS over REC-15 step D's world and this card's rows (support/nh-302/world.ts), at step D's fixed clock. AC-6's API file part
 * and AC-8 read files as text. They run once, at 1280: nothing there has a screen width. Screen tests (AC-4, AC-5, AC-7, AC-9) run at 1280
 * and 390 wide over the shared fakes (REC-UI-03 step 2's and step 4's, unchanged), each made to send `decider_name` the way the server will
 * (support/nh-302/screens.ts). AC-10 is the one dev test. No test calls AWS, Bedrock or any paid AI.
 *
 * Planned green before the build (guards that hold on develop today, proved by planted faults): AC-9 (C06, C07, K08, K09); AC-5's "no line
 * for a hidden value" and "never on the guest page"; AC-7's "every other refusal" and "HR's sheet is unchanged"; AC-10's seed test (the seed
 * function is part of this lock). AC-8's "nothing else" test skips on a change that does not touch lambda/submitVote/read.mjs (it judges the
 * change's own diff).
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const LINE = (name: string) => `Scores are advice. ${name} decides.`;
const NOT_FOUND = JSON.stringify({ error: 'Not found' });
/** GET /v1/interviews/{id}'s keys today (REC-UI-03 step 3, rule 3) and the one this card adds. */
const ONE_KEYS = ['at', 'can', 'candidate_first', 'candidate_last', 'criteria', 'decider_name', 'id', 'my_feedback', 'my_vote', 'role_title', 'status', 'type'];
let docCache: Doc | undefined;
const doc = () => (docCache ??= readDoc());

function ok(r: Run, label: string): any {
  expect(r.error, `${label}: the handler did not throw (${r.error?.message})`).toBeUndefined();
  expect(statusOf(r), `${label}: 200 (${say(r)})`).toBe(200);
  return bodyOf(r);
}
/** The decider_name of a 200 answer; the key must be there (null or a string). */
function deciderOf(r: Run, label: string): unknown {
  const b = ok(r, label);
  expect(b && typeof b === 'object' && 'decider_name' in b, `${label}: decider_name is in the answer`).toBe(true);
  return b?.decider_name;
}
/** Every answer passes api/openapi.yaml for its route and status. */
function fits(label: string, route: string, r: Run) {
  const s = statusOf(r)!;
  expect.soft(checker(doc()).check(answerSchema(doc(), route, s), bodyOf(r)).map((p) => `${route} ${s}: ${p}`), `${label}: the answer passes api/openapi.yaml`).toEqual([]);
}
/** The whole response as the caller gets it (status, headers, body bytes). */
const raw = (r: Run) => ({ statusCode: r.response?.statusCode, headers: r.response?.headers, body: r.response?.body });
const awsOf = (r: Run) => (r.calls as any[]).filter((c) => c.service !== 'log');
const logsOf = (r: Run) => (r.calls as any[]).filter((c) => c.service === 'log').map((c) => `${c.message}${c.extra === undefined ? '' : ' ' + JSON.stringify(c.extra)}`);
const writesOf = (r: Run) => awsOf(r).filter((c) => c.service === 'dynamodb' && /Put|Update|Delete|BatchWrite|TransactWrite/.test(String(c.op)));
/** Every key and every string or number value of a value, at every depth. */
function walk(v: unknown, keys: string[] = [], values: string[] = []): { keys: string[]; values: string[] } {
  if (Array.isArray(v)) v.forEach((x) => walk(x, keys, values));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { keys.push(k); walk(x, keys, values); }
  else if (typeof v === 'string' || typeof v === 'number') values.push(String(v));
  return { keys, values };
}
/** An interview row of company A's candidate cal with this id (panel p1, started, TECH). */
const ivRow = (id: string) => av({
  PK: `CANDIDATE#${N.cal}`, SK: `INTERVIEW#${id}`, interviewId: id, candidateId: N.cal, tenant_id: A, tenantId: A, interviewType: 'TECHNICAL', status: 'SCHEDULED',
  scheduledAt: '2026-11-23T10:00:00.000Z', panelMemberIds: [P.p1], votesRequired: 1, createdAt: '2026-11-22T06:00:00.000Z', criteria_snapshot: TECH,
});
const withRows = (t: Tables, rows: ReturnType<typeof av>[]): Tables => { const out = structuredClone(t); out[TABLE.state] = [...(out[TABLE.state] ?? []), ...rows]; return out; };
const allLevels = (t: Tables, d: 'HR_ONLY' | 'HR_OR_HM') => withDecider(t, d);

// ================================================================ server

test.describe('NH-302 server: who decides, on the two interview reads (Lambda tests)', () => {
  test('AC-1 The interviews list: decider_name is the hiring manager\'s given and family name when the level\'s decider is HR_OR_HM, the same for a Recruiter, the hiring manager and a panel member; null for HR_ONLY, an unknown level, no hiring manager, another company\'s hiring manager, a person not in the pool or with no name, and when the Member row or pool read throws; the candidate\'s own settings version decides; company B gets the 404 as today', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(8 * 60_000);
    const t = world();
    const callers = [C.recruiter, WHO.hm, WHO.p1];
    for (const who of callers) {
      const r = listRun(who, N.cal, t);
      expect.soft(deciderOf(r, `${who.name} reads cal`), `${who.name}: the hiring manager's name`).toBe(HM_NAME);
      fits(`${who.name} reads cal`, LIST, r);
    }
    // The name is the pool's, never the caller's own token: a hiring manager and a panel member whose tokens carry other names.
    const claims = { given_name: 'Zz', family_name: 'Token', name: 'Zz Token' };
    for (const who of [WHO.hm, WHO.p1]) expect.soft(deciderOf(listRun(who, N.cal, t, { claims }), `${who.name} with name claims`), `${who.name}: from the pool, not the token`).toBe(HM_NAME);
    // Nothing sent in a query or a body moves it.
    expect.soft(deciderOf(listRun(C.recruiter, N.cal, t, { query: { decider_name: 'Zz Query', hiringManagerId: H.hmB }, body: { decider_name: 'Zz Body' } }), 'query and body'), 'query and body are not read').toBe(HM_NAME);

    // The level's decider: HR_ONLY for MID gives null for every caller; JUNIOR (still HR_OR_HM) keeps the name.
    const midOnly = withDecider(t, 'HR_ONLY', 'MID');
    for (const who of callers) expect.soft(deciderOf(listRun(who, N.cal, midOnly), `${who.name}, MID HR_ONLY`), `${who.name}: HR_ONLY is null`).toBeNull();
    expect.soft(deciderOf(listRun(C.recruiter, N.jun, midOnly), 'jun, JUNIOR HR_OR_HM'), 'the candidate\'s own level is read').toBe(HM_NAME);
    expect.soft(deciderOf(listRun(C.recruiter, N.jun, withDecider(t, 'HR_ONLY', 'JUNIOR')), 'jun, JUNIOR HR_ONLY'), 'JUNIOR HR_ONLY').toBeNull();
    expect.soft(deciderOf(listRun(C.recruiter, N.cal, withDecider(t, 'HR_ONLY', 'JUNIOR')), 'cal, only JUNIOR HR_ONLY'), 'another level\'s setting does not move MID').toBe(HM_NAME);
    expect.soft(deciderOf(listRun(C.recruiter, N.odd, t), 'odd (INTERN)'), 'a level with no decider setting').toBeNull();

    // No hiring manager, a deleted one, one with no name, and another company's person.
    for (const k of ['none', 'gone', 'blank', 'calB'] as const) expect.soft(deciderOf(listRun(C.recruiter, N[k], t), k), `${k}: null`).toBeNull();
    const bRun = listRun(C.recruiter, N.calB, t, { legacy: A });
    expect.soft(deciderOf(bRun, 'calB'), 'another company\'s hiring manager: null').toBeNull();
    expect.soft(poolAsked(bRun), 'the pool is never asked about another company\'s person').not.toContain(H.hmB);
    expect.soft(JSON.stringify(bodyOf(bRun)), 'nothing of B\'s person').not.toMatch(/Bonga|Bmanager/);
    // A hiring manager id that is not in sign-in form is null with no pool read.
    const oddId = withCandidate(t, N.cal, { hiringManagerId: 'sub-hm-a' });
    const oddRun = listRun(C.recruiter, N.cal, oddId);
    expect.soft(deciderOf(oddRun, 'old-style id'), 'an id not in sign-in form').toBeNull();
    expect.soft(poolAsked(oddRun), 'no pool read for it (panel people\'s names are still read, as step D does)').not.toContain('sub-hm-a');

    // A failed read never fails the answer.
    for (const faults of [{ pool: { [H.hm]: 'InternalErrorException' } }, { pool: { [H.hm]: 'TooManyRequestsException' } }, { member: { [H.hm]: 'ProvisionedThroughputExceededException' } }]) {
      const r = listRun(C.recruiter, N.cal, t, { faults });
      expect.soft(deciderOf(r, JSON.stringify(faults)), `${JSON.stringify(faults)}: null, still 200`).toBeNull();
      expect.soft(JSON.stringify(bodyOf(r)), 'no error text in the answer').not.toMatch(/zz-rec15d-fault-message|Exception/);
      expect.soft(logsOf(r).join('\n'), 'no error message in the logs').not.toContain('zz-rec15d-fault-message');
      expect.soft(r.response?.body ? JSON.parse(r.response.body).interviews?.length : -1, 'the interviews still come').toBe(1);
    }

    // The settings the candidate is held to decide. Version 1 HR_OR_HM, version 2 HR_ONLY: cal (held to v1) keeps the name, loose (no lock,
    // the active v2) is null. And the other way round.
    const v2only = withNewVersion(t, A, 'REJECTION_RULES', (d) => { for (const l of Object.keys(d.decider)) d.decider[l] = 'HR_ONLY'; return d; }).t;
    expect.soft(deciderOf(listRun(C.recruiter, N.cal, v2only), 'cal held to v1 (HR_OR_HM)'), 'held to v1: the name').toBe(HM_NAME);
    expect.soft(deciderOf(listRun(C.recruiter, N.loose, v2only), 'loose on active v2 (HR_ONLY)'), 'no lock, active HR_ONLY: null').toBeNull();
    const v2hm = withNewVersion(allLevels(t, 'HR_ONLY'), A, 'REJECTION_RULES', (d) => { for (const l of Object.keys(d.decider)) d.decider[l] = 'HR_OR_HM'; return d; }).t;
    expect.soft(deciderOf(listRun(C.recruiter, N.cal, v2hm), 'cal held to v1 (HR_ONLY)'), 'held to v1 HR_ONLY: null').toBeNull();
    expect.soft(deciderOf(listRun(C.recruiter, N.loose, v2hm), 'loose on active v2 (HR_OR_HM)'), 'no lock, active HR_OR_HM: the name').toBe(HM_NAME);

    // Company B: the same 404 as today, nothing of A.
    for (const who of [C.recruiterB, WHO.hmB]) {
      const r = listRun(who, N.cal, t);
      expect.soft([statusOf(r), r.response?.body], `${who.name} on A's candidate: 404`).toEqual([404, NOT_FOUND]);
    }
  });

  test('AC-2 One interview (GET /v1/interviews/{id}): its panel member gets decider_name by the same rules; every refusal is unchanged, the same 404 to the byte as an id that does not exist, with no name', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(8 * 60_000);
    const t = world();
    const r = oneRun(WHO.p1, IV.cal, t);
    expect.soft(deciderOf(r, 'p1 reads ivCal'), 'the hiring manager\'s name').toBe(HM_NAME);
    fits('p1 reads ivCal', ONE, r);
    expect.soft(deciderOf(oneRun(WHO.p1, IV.cal, t, { claims: { given_name: 'Zz', family_name: 'Token', name: 'Zz Token' } }), 'name claims'), 'from the pool, not the token').toBe(HM_NAME);
    // The hiring manager on the panel sees their own name (D-302.4).
    const hmPanel = withRows(t, []);
    hmPanel[TABLE.state] = hmPanel[TABLE.state]!.map((row) => (row['SK']?.['S'] === `INTERVIEW#${IV.cal}` ? { ...row, ...av({ panelMemberIds: [P.p1, H.hm] }) } : row));
    expect.soft(deciderOf(oneRun(WHO.hm, IV.cal, hmPanel), 'the hiring manager on the panel'), 'their own name too').toBe(HM_NAME);

    expect.soft(deciderOf(oneRun(WHO.p1, IV.cal, withDecider(t, 'HR_ONLY', 'MID')), 'MID HR_ONLY'), 'HR_ONLY: null').toBeNull();
    expect.soft(deciderOf(oneRun(WHO.p1, IV.jun, withDecider(t, 'HR_ONLY', 'MID')), 'jun, JUNIOR HR_OR_HM'), 'the candidate\'s own level').toBe(HM_NAME);
    for (const k of ['none', 'gone', 'blank', 'calB', 'odd'] as const) expect.soft(deciderOf(oneRun(WHO.p1, IV[k], t), k), `${k}: null`).toBeNull();
    const bRun = oneRun(WHO.p1, IV.calB, t);
    expect.soft(poolAsked(bRun), 'the pool is never asked about another company\'s person').not.toContain(H.hmB);
    for (const faults of [{ pool: { [H.hm]: 'InternalErrorException' } }, { member: { [H.hm]: 'ProvisionedThroughputExceededException' } }]) {
      const f = oneRun(WHO.p1, IV.cal, t, { faults });
      expect.soft(deciderOf(f, JSON.stringify(faults)), `${JSON.stringify(faults)}: null, still 200`).toBeNull();
      expect.soft(JSON.stringify(bodyOf(f)), 'no error text').not.toMatch(/zz-rec15d-fault-message|Exception/);
    }
    const v2only = withNewVersion(t, A, 'REJECTION_RULES', (d) => { for (const l of Object.keys(d.decider)) d.decider[l] = 'HR_ONLY'; return d; }).t;
    expect.soft(deciderOf(oneRun(WHO.p1, IV.cal, v2only), 'held to v1'), 'held to v1 HR_OR_HM: the name').toBe(HM_NAME);
    expect.soft(deciderOf(oneRun(WHO.p1, IV.loose, v2only), 'loose, active v2'), 'no lock, active HR_ONLY: null').toBeNull();
    const v2hm = withNewVersion(allLevels(t, 'HR_ONLY'), A, 'REJECTION_RULES', (d) => { for (const l of Object.keys(d.decider)) d.decider[l] = 'HR_OR_HM'; return d; }).t;
    expect.soft(deciderOf(oneRun(WHO.p1, IV.cal, v2hm), 'held to v1 HR_ONLY'), 'held to v1 HR_ONLY: null').toBeNull();
    expect.soft(deciderOf(oneRun(WHO.p1, IV.loose, v2hm), 'loose, active v2 HR_OR_HM'), 'no lock, active HR_OR_HM: the name').toBe(HM_NAME);
    // A candidate held to a settings version that is gone: the read that never needed settings before still answers 200, with no name.
    const gone = withCandidate(t, N.cal, { settingVersions: { REJECTION_RULES: 97 } });
    const goneRun = oneRun(WHO.p1, IV.cal, gone);
    expect.soft(deciderOf(goneRun, 'held to a missing version'), 'a missing settings version: null, still 200').toBeNull();
    expect.soft(JSON.stringify(bodyOf(goneRun)), 'no error text').not.toMatch(/SETTING_VERSION|Exception|Error/);

    // Refusals: an unknown id, a company A person not on the panel (the hiring manager, a Recruiter), company B's person, B's id from A.
    const nobody = raw(oneRun(WHO.p1, 'iv-nh302-nobody-has-this', t));
    expect(nobody.statusCode, 'an unknown id: 404').toBe(404);
    expect(nobody.body).toBe(NOT_FOUND);
    for (const [label, run] of [
      ['the hiring manager, not on the panel', () => oneRun(WHO.hm, IV.cal, t)],
      ['a Recruiter, not on the panel', () => oneRun(C.recruiter, IV.cal, t)],
      ['company B\'s manager on A\'s interview', () => oneRun(WHO.hmB, IV.cal, t)],
      ['A\'s panel member on B\'s interview', () => oneRun(WHO.p1, IV.bee, t)],
    ] as const) {
      const x = run();
      expect.soft(raw(x), `${label}: the same 404 to the byte`).toEqual(nobody);
    }
  });

  test('AC-3 Nothing new but decider_name: the one-interview answer has exactly its old keys and decider_name, the list exactly interviews, required and decider_name; no id, email, phone, level or setting value of the hiring manager; no name in a log line; the reads write nothing (an unlocked candidate stays unlocked)', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(6 * 60_000);
    const t = world();
    const one = ok(oneRun(WHO.p1, IV.cal, t), 'p1 reads ivCal');
    expect.soft(Object.keys(one).filter((k) => k !== 'why').sort(), 'exactly the old keys and decider_name').toEqual(ONE_KEYS);
    const given = withRows(t, [av({ PK: `CANDIDATE#${N.cal}`, SK: `VOTE#${P.p1}#2026-11-23T11:00:00.000Z`, voterId: P.p1, candidateId: N.cal, interviewId: IV.cal, tenant_id: A, tenantId: A, rating: 'YES', scores: { technical: 4, communication: 4 }, createdAt: '2026-11-23T11:00:00.000Z' })]);
    const g = ok(oneRun(WHO.p1, IV.cal, given), 'p1 after voting');
    expect.soft([Object.keys(g).filter((k) => k !== 'why').sort(), g.why, g.decider_name], 'given: the same keys and why, the name too').toEqual([ONE_KEYS, 'GIVEN', HM_NAME]);
    for (const who of [C.recruiter, WHO.hm, WHO.p1]) {
      const l = ok(listRun(who, N.cal, t), `${who.name} lists`);
      expect.soft(Object.keys(l).sort(), `${who.name}: the list holds interviews, required and decider_name only`).toEqual(['decider_name', 'interviews', 'required']);
      const { values } = walk(l);
      for (const v of [H.hm, ...HM_OTHER, 'HR_OR_HM', 'HR_ONLY']) expect.soft(values, `${who.name}: never "${v}"`).not.toContain(v);
      expect.soft(values.filter((v) => v.includes('Zanele') || v.includes('Hlophe')), `${who.name}: the name once, as decider_name`).toEqual([HM_NAME]);
    }
    const { values } = walk(one);
    for (const v of [H.hm, ...HM_OTHER, 'HR_OR_HM', 'HR_ONLY', 'MID']) expect.soft(values, `one interview: never "${v}"`).not.toContain(v);
    // Reads write nothing: every run of AC-1 and AC-2's kinds, and the unlocked candidate (a settings lock would be an UpdateItem on its row).
    const runs = [listRun(C.recruiter, N.loose, t), oneRun(WHO.p1, IV.loose, t), listRun(WHO.hm, N.cal, t), oneRun(WHO.p1, IV.cal, t), listRun(WHO.p1, N.loose, t)];
    for (const r of runs) {
      expect.soft(writesOf(r).map((c) => `${c.op} ${c.table}`), 'no write').toEqual([]);
      const logs = logsOf(r).join('\n');
      for (const v of ['Zanele', 'Hlophe', ...HM_OTHER]) expect.soft(logs, `no "${v}" in a log line`).not.toContain(v);
    }
    const looseAfter = (runs[0]!.tables[TABLE.state] ?? []).find((row) => row['PK']?.['S'] === `CANDIDATE#${N.loose}` && row['SK']?.['S'] === 'SAGA');
    expect.soft(looseAfter && 'settingVersions' in looseAfter, 'the unlocked candidate stays unlocked').toBe(false);
  });

  test('AC-6 F-4: an interview id over 100 characters or with a character outside A-Z a-z 0-9 _ - gets the same 404 with no read of the interview tables or the pool; 100 good characters still reach the read; the API file marks the nullable fields and decider_name', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(6 * 60_000);
    const long100 = `iv-${'x'.repeat(97)}`;
    const mixed = 'iv_NH302-Az09';
    const t = withRows(world(), [ivRow(long100), ivRow(mixed)]);
    const nobody = raw(oneRun(WHO.p1, 'iv-nh302-nobody-has-this', t));
    expect(nobody.body).toBe(NOT_FOUND);
    const bad = [`iv-${'x'.repeat(98)}`, 'a'.repeat(5000), 'iv nh302 cal', 'iv-nh302-cal/x', 'iv.nh302', 'iv-nh302-café', '..', 'iv-nh302-cal%00', 'iv-nh302-cal\n', 'iv+nh302', 'iv:nh302', '%2e%2e'];
    for (const id of bad) {
      const r = oneRun(WHO.p1, id, t);
      expect.soft(raw(r), `"${id.slice(0, 40)}" (${id.length}): the same 404`).toEqual(nobody);
      // Only the Recruitment check's own read may happen (T-302.1): nothing of the state or config table, no Member row, no pool.
      const other = awsOf(r).filter((c) => !(c.service === 'dynamodb' && c.op === 'GetItem' && /tenants$/.test(String(c.table))));
      expect.soft(other.map((c) => `${c.service} ${c.op} ${c.table ?? ''}`), `"${id.slice(0, 40)}": no read of the interview`).toEqual([]);
      expect.soft(r.error, 'no throw').toBeUndefined();
    }
    expect.soft(long100.length).toBe(100);
    for (const id of [long100, mixed]) {
      const r = oneRun(WHO.p1, id, t);
      expect.soft(ok(r, `${id.length} good characters`).id, `${id}: read`).toBe(id);
      expect.soft(awsOf(r).some((c) => c.op === 'Query' && c.input?.IndexName === 'interview-id-index'), `${id}: the read reached the index`).toBe(true);
    }
    // The API file (OpenAPI 3.0.3).
    const s = answerSchema(doc(), ONE, 200);
    const props = s?.properties ?? {};
    for (const k of ['candidate_first', 'candidate_last', 'type', 'at', 'status', 'role_title']) expect.soft([props[k]?.type, props[k]?.nullable], `${ONE} 200 ${k}: a nullable string`).toEqual(['string', true]);
    expect.soft([props['my_vote']?.nullable, props['my_vote']?.properties?.rating?.type, props['my_vote']?.properties?.rating?.nullable, props['my_vote']?.properties?.overall?.nullable], 'my_vote, its rating and overall: nullable').toEqual([true, 'string', true, true]);
    expect.soft([props['decider_name']?.type, props['decider_name']?.nullable], `${ONE} 200 decider_name: a nullable string`).toEqual(['string', true]);
    const list = doc().components?.schemas?.['InterviewList'];
    expect.soft([list?.properties?.decider_name?.type, list?.properties?.decider_name?.nullable], 'InterviewList.decider_name: a nullable string').toEqual(['string', true]);
    expect.soft(list?.required ?? [], 'InterviewList: decider_name is not required (T-302.3: the shared fakes of the list send none and check the file)').not.toContain('decider_name');
    // The app's types follow the file.
    const dts = readFileSync(join(__dirname, '..', '..', 'src', 'app', 'core', 'api', 'openapi.d.ts'), 'utf8');
    expect.soft(dts, 'openapi.d.ts carries decider_name').toMatch(/decider_name\??: string \| null/);
  });

  test('AC-8 The grant (on today\'s files): the submitVote role holds AdminGetUser on the Naleko pool and Query on the tenants table, as scheduleInterview\'s role does; the submitVote function has COGNITO_POOL_ID and LEGACY_TENANT_ID with scheduleInterview\'s values', async ({}, testInfo) => {
    once(testInfo.project.name);
    const all = policyLines();
    const sv = all['talent-flow-infra/submit_vote']?.pairs ?? [];
    const si = all['talent-flow-infra/schedule_interview']?.pairs ?? [];
    const POOL = /^Allow cognito-idp:AdminGetUser arn:aws:cognito-idp:af-south-1:\d{12}:userpool\/\$\{local\.tf_naleko_pool_id\} null$/;
    const MEMBERS = /^Allow dynamodb:Query arn:aws:dynamodb:af-south-1:\d{12}:table\/\$\{local\.tf_tenants_table\} null$/;
    expect.soft(si.filter((l) => POOL.test(l) || MEMBERS.test(l)).length, 'scheduleInterview\'s two name lines (the model)').toBe(2);
    expect.soft(sv.filter((l) => POOL.test(l)), 'submitVote: AdminGetUser on the Naleko pool, once').toHaveLength(1);
    expect.soft(sv.filter((l) => MEMBERS.test(l)), 'submitVote: Query on the tenants table itself, once').toHaveLength(1);
    expect.soft(sv.filter((l) => /cognito-idp/.test(l) && !POOL.test(l)), 'no other sign-in pool line').toEqual([]);
    const env = (fn: string) => { const l = lambdaNamed(fn); expect(l, `${fn} is one function`).toHaveLength(1); return settingsOf(l[0]!.block); };
    const s = env('submitVote');
    const i = env('scheduleInterview');
    for (const k of ['COGNITO_POOL_ID', 'LEGACY_TENANT_ID']) expect.soft([s.get(k), s.get(k) !== undefined && s.get(k) === i.get(k)], `submitVote ${k}: as scheduleInterview has it`).toEqual([i.get(k), true]);
  });

  test('AC-8 The grant (judged on this change): submitVote\'s policy gains exactly the two lines and loses nothing; no wildcard; no other policy, role, route, function or Terraform resource changes but submitVote\'s two settings; no table item', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const base = baseCommit();
    const changed = changedFiles(base);
    test.skip(!changed.includes('lambda/submitVote/read.mjs'), 'this change does not touch lambda/submitVote/read.mjs, so it is not NH-302\'s build');
    expect(changed.filter((f) => /^(infra|talent-flow-infra)\//.test(f) && !['talent-flow-infra/talent-flow-iam.tf', 'talent-flow-infra/talent-flow-lambdas.tf'].includes(f)), 'Terraform changes only in talent-flow-iam.tf and talent-flow-lambdas.tf').toEqual([]);
    const POOL = /^Allow cognito-idp:AdminGetUser arn:aws:cognito-idp:af-south-1:(?:\d{12}|\$\{var\.aws_account_id\}):userpool\/\$\{local\.tf_naleko_pool_id\} null$/;
    const MEMBERS = /^Allow dynamodb:Query arn:aws:dynamodb:af-south-1:(?:\d{12}|\$\{var\.aws_account_id\}):table\/\$\{local\.tf_tenants_table\} null$/;
    for (const stack of ['infra', 'talent-flow-infra'] as const) {
      const was = policies(filesAt(base, stack));
      const is = policies(filesNow(stack));
      expect.soft([...is.keys()].sort(), `${stack}: the same policies`).toEqual([...was.keys()].sort());
      for (const [label, p] of is) {
        const before = was.get(label);
        if (!before) continue;
        if (stack === 'talent-flow-infra' && label === 'submit_vote') {
          const gained = p.lines.filter((l) => !before.lines.includes(l));
          expect.soft(gained.filter((l) => !POOL.test(l) && !MEMBERS.test(l)), 'submitVote gains nothing but the two lines').toEqual([]);
          expect.soft([gained.filter((l) => POOL.test(l)).length, gained.filter((l) => MEMBERS.test(l)).length], 'each once').toEqual([1, 1]);
          expect.soft(before.lines.filter((l) => !p.lines.includes(l)), 'submitVote loses nothing').toEqual([]);
          expect.soft(gained.filter((l) => / \*( |$)|:\*$|\*/.test(l.split(' ')[2] ?? '') || /\*/.test(l.split(' ')[1] ?? '')), 'no wildcard').toEqual([]);
        } else {
          expect.soft(p.lines, `${stack} ${label}: unchanged`).toEqual(before.lines);
        }
      }
      const rWas = resources(filesAt(base, stack));
      const rIs = resources(filesNow(stack));
      expect.soft([...rIs.keys()].filter((k) => !rWas.has(k)), `${stack}: no new resource`).toEqual([]);
      expect.soft([...rWas.keys()].filter((k) => !rIs.has(k)), `${stack}: nothing removed`).toEqual([]);
      for (const [k, v] of rIs) {
        if (k === 'aws_iam_role_policy.submit_vote' || k === 'aws_lambda_function.submit_vote') continue;
        if (rWas.has(k)) expect.soft(v, `${stack} ${k}: unchanged`).toBe(rWas.get(k));
      }
      expect.soft([...rIs.keys()].filter((k) => k.startsWith('aws_dynamodb_table_item.')), `${stack}: no table item`).toEqual([]);
    }
    // The function itself: exactly two settings more, nothing else.
    const fnWas = resources(filesAt(base, 'talent-flow-infra')).get('aws_lambda_function.submit_vote') ?? '';
    const fnIs = resources(filesNow('talent-flow-infra')).get('aws_lambda_function.submit_vote') ?? '';
    const strip = (s: string) => s.replace(/COGNITO_POOL_ID=local\.tf_naleko_pool_id/, '').replace(/LEGACY_TENANT_ID=var\.roles_legacy_tenant_id/, '');
    expect.soft([fnIs.includes('COGNITO_POOL_ID=local.tf_naleko_pool_id'), fnIs.includes('LEGACY_TENANT_ID=var.roles_legacy_tenant_id')], 'the two settings').toEqual([true, true]);
    expect.soft(strip(fnIs), 'nothing else changes on the function').toBe(strip(fnWas));
  });
});

// ================================================================ Screens (AC-4, AC-5, AC-7, AC-9): fakes only, 1280 and 390

const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
const NAME = 'Zanele Hlophe';
/** Values that must never draw the line: missing, null, empty, spaces only, a number, a list (rule A3). */
const HIDDEN: Array<[string, unknown]> = [['no decider_name key', ABSENT], ['null', null], ['an empty string', ''], ['spaces only', '   '], ['a number', 42], ['a list', [NAME]]];
const ADVICE = /Scores are advice|decides/;
const sastS = (day: number, hh: number, mm = 0) => iso(Date.UTC(2026, 10, day, hh - 2, mm));
/** a precedes b in the page (document order). */
async function before(a: Locator, b: Locator): Promise<boolean> {
  const other = await b.elementHandle();
  return a.evaluate((x, y) => !!(x.compareDocumentPosition(y as Node) & Node.DOCUMENT_POSITION_FOLLOWING), other);
}
async function boxOf(l: Locator): Promise<{ x: number; y: number; w: number; h: number }> {
  const b = await l.boundingBox();
  expect(b, 'it has a box').not.toBeNull();
  return { x: Math.round(b!.x), y: Math.round(b!.y), w: Math.round(b!.width), h: Math.round(b!.height) };
}
/** The line is drawn, readable and whole: a box inside the window's width, its text not cut (no overflow), not hidden by style. */
async function whole(line: Locator, label: string): Promise<void> {
  await line.scrollIntoViewIfNeeded();
  await expect(line, `${label}: visible`).toBeVisible();
  const b = await boxOf(line);
  const vw = line.page().viewportSize()!.width;
  expect.soft(b.w > 0 && b.h > 0 && b.x >= 0 && b.x + b.w <= vw + 1, `${label}: inside the window (${JSON.stringify(b)}, ${vw} wide)`).toBe(true);
  expect.soft(await line.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1 && getComputedStyle(el).visibility === 'visible' && Number(getComputedStyle(el).opacity) > 0.5), `${label}: not cut or faded`).toBe(true);
}

// ---------------------------------------------------------------- HR's capture sheet
type SFx = {
  page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; record: RecordFake | null; events: EventsFake | null;
  interviews: InterviewsFake | null; sched: ScheduleFake | null; closer: CloseFake | null; voter: VoteFake | null; deciders: Deciders;
};
const BONGANI = 'cand-bongani';
const TENDAI = 'cand-tendai';
const SNAP: Snapshot = [{ key: 'forklift_safety', label: 'Forklift safety' }, { key: 'route_planning', label: 'Route planning' }, { key: 'customer_care', label: 'Talks to customers' }];
const capIv = (id = 'iv-cap'): Iv => iv(id, sastS(18, 9), 'SCHEDULED', {
  type: 'TECHNICAL', can: canOf({ capture_feedback: true, mark_done: true }),
  panel: [person('Sipho Ndlovu', 'WAITING', { person_id: 'sub-a-sipho' }), voted('Lerato Mokoena', 'YES', 4, null, { person_id: 'sub-a-lerato' }), person('Thabo Khumalo', 'WAITING', { person_id: 'sub-a-thabo' })],
});
const STITLE = FW.title('Bongani', 'Mthembu');
const FILL = { person: 'Thabo Khumalo', scores: [5, 3, 4], decision: 'Yes', criteria: SNAP };
/** Opens the candidate's Interviews tab on the interview and presses "Capture feedback"; `seed` false keeps the list the test set. */
async function sheetOn(fx: SFx, cand = BONGANI, ivId = 'iv-cap', title = STITLE, seed = true, inApp = false): Promise<Locator> {
  fx.voter!.snapshot(ivId, SNAP);
  if (seed) fx.sched!.set(cand, [capIv(ivId)], { done: 1, total: 3 });
  const to = `/hire/candidates/${cand}?tab=interviews&interview=${ivId}`;
  if (inApp) await fx.page.evaluate((x) => { history.pushState({}, '', x); dispatchEvent(new PopStateEvent('popstate', { state: {} })); }, to);
  else await fx.page.goto(to);
  if (inApp) await expect(personHeader(fx.page)).toContainText(title.replace('Interview feedback for ', ''));
  await expect(personHeader(fx.page)).toBeVisible();
  await interviewsDrawn(fx.page);
  await captureButton(fx.page).click();
  const s = sheetOf(fx.page, title);
  await expect(s).toBeVisible();
  await expect(picker(s)).toBeVisible();
  // Settled as REC-UI-03 step 2 judges it: the same box on two frames in a row, and at 1280 the drawer's right edge on the window's.
  await expect.poll(async () => s.evaluate((el) => new Promise<string>((done) => {
    const a = JSON.stringify(el.getBoundingClientRect());
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const right = Math.round(el.getBoundingClientRect().right);
      const edge = window.innerWidth < 768 || Math.abs(right - document.documentElement.clientWidth) <= 1 || Math.abs(right - window.innerWidth) <= 1;
      done(a === JSON.stringify(el.getBoundingClientRect()) && edge ? 'still' : 'moving');
    }));
  })), { message: 'the sheet has stopped moving', timeout: 10_000 }).toBe('still');
  return s;
}
const lineIn = (s: Locator) => s.getByText(ADVICE);
/** Empty boxes left between Notes and Cancel: drawn (height above 0), no words, no child element, and neither around Notes nor around Cancel. */
async function emptyBetween(scope: Locator, notes: Locator, cancel: Locator): Promise<string[]> {
  const n = await notes.elementHandle();
  const c = await cancel.elementHandle();
  return scope.evaluate((root, [a, b]) => [...root.querySelectorAll('*')].filter((el) => {
    if (el.contains(a as Node) || el.contains(b as Node) || (a as Node).contains(el) || (b as Node).contains(el)) return false;
    const after = !!((a as Node).compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    const before = !!(el.compareDocumentPosition(b as Node) & Node.DOCUMENT_POSITION_FOLLOWING);
    if (!after || !before || el.children.length) return false;
    const r = el.getBoundingClientRect();
    return r.height > 0 && !((el as HTMLElement).innerText ?? '').trim() && !/^(BUTTON|INPUT|TEXTAREA|SELECT|SVG|PATH|IMG)$/i.test(el.tagName);
  }).map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`), [n, c]);
}
/** Where the sheet's parts sit, for "no leftover gap": the buttons against Notes (phone) or against the sheet (drawer). */
async function sheetLayout(s: Locator): Promise<string> {
  const n = await boxOf(notesBox(s));
  const c = await boxOf(cancelOf(s));
  const b = await boxOf(submitOf(s));
  const sh = await boxOf(s);
  return JSON.stringify({ notesToCancel: c.y - (n.y + n.h), cancelX: c.x - sh.x, submitX: b.x - sh.x, buttonsTop: c.y - sh.y });
}

test.describe('AC-4 HR\'s capture sheet shows the decider line', () => {
  test.beforeEach(noBackendOnly);

  sheetTest('AC-4 With a name, the sheet shows exactly "Scores are advice. {name} decides." once: after Notes and before the buttons (at 1280 in the drawer\'s footer row with Cancel and Submit, as the kit draws it); at 390 also before the failure line; whole and readable', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, deciders }) => {
    const fx: SFx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, deciders };
    deciders.set(BONGANI, NAME);
    await enter(page, signIn, cognito, modules, hire, PEOPLE.recruiterA);
    const s = await sheetOn(fx);
    const line = lineIn(s);
    await expect(line).toHaveCount(1);
    await expect(line).toHaveText(LINE(NAME));
    await expect(page.getByText(ADVICE), 'once in the whole page').toHaveCount(1);
    await whole(line, 'the line');
    expect(await before(notesBox(s), line), 'after Notes').toBe(true);
    expect(await before(line, cancelOf(s)), 'before Cancel').toBe(true);
    expect(await before(line, submitOf(s)), 'before Submit').toBe(true);
    if (!isPhone()) {
      expect(await line.evaluate((el, c) => !!el.parentElement && el.parentElement.contains(c as Node), await cancelOf(s).elementHandle()), 'at 1280 the line sits in the row of Cancel and Submit (kit: the drawer footer\'s note)').toBe(true);
      const l = await boxOf(line);
      const c = await boxOf(cancelOf(s));
      expect(Math.abs((l.y + l.h / 2) - (c.y + c.h / 2)) <= c.h / 2, 'drawn on the row of the buttons').toBe(true);
    } else {
      const n = await boxOf(notesBox(s));
      const l = await boxOf(line);
      const c = await boxOf(submitOf(s));
      expect([l.y >= n.y + n.h - 1, l.y + l.h <= c.y + 1], 'at 390 drawn between Notes and the buttons').toEqual([true, true]);
    }
    // The failure line: at 390 the decider line comes first (T-302.2: at 1280 their order is not judged).
    await fillSheet(s, FILL);
    voter!.refuse({ status: 500, body: { error: 'Internal error' } });
    await submitOf(s).click();
    await expect(dangerOf(s)).toBeVisible();
    await expect(line, 'the line stays after a failed save').toHaveText(LINE(NAME));
    if (isPhone()) expect(await before(line, dangerOf(s)), 'at 390 the line is before the failure line').toBe(true);
  });

  sheetTest('AC-4 No line, and no leftover gap, when decider_name is missing, null, empty, spaces only, a number or a list: the sheet sits exactly as it does with no key', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, deciders }) => {
    test.setTimeout(150_000);
    const fx: SFx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, deciders };
    await enter(page, signIn, cognito, modules, hire, PEOPLE.recruiterA);
    let baseline = '';
    for (const [label, v] of HIDDEN) {
      deciders.set(BONGANI, v);
      const s = await sheetOn(fx);
      await expect(page.getByText(ADVICE), `${label}: no line`).toHaveCount(0);
      expect(await s.innerText(), `${label}: no word of it`).not.toMatch(/advice|decides|\b42\b|null|undefined|\[object/i);
      expect(await emptyBetween(s, notesBox(s), cancelOf(s)), `${label}: no empty box left between Notes and the buttons`).toEqual([]);
      const lay = await sheetLayout(s);
      if (!baseline) baseline = lay;
      expect(lay, `${label}: the buttons sit where they sit with no key (no empty line left behind)`).toBe(baseline);
      await cancelOf(s).click();
      await expect(s).toHaveCount(0);
    }
  });

  sheetTest('AC-4 The line follows the candidate: Bongani\'s sheet names his hiring manager, Tendai\'s (null) has no line, Bongani\'s again has it; the name comes only from that candidate\'s interviews answer', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, deciders }) => {
    const fx: SFx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, deciders };
    record!.set(TENDAI, { role_title: null });
    sched!.set(TENDAI, [capIv('iv-t')], { done: 0, total: 2 });
    deciders.set(BONGANI, NAME);
    deciders.set(TENDAI, null);
    await enter(page, signIn, cognito, modules, hire, PEOPLE.recruiterA);
    sched!.set(BONGANI, [capIv('iv-cap')], { done: 1, total: 3 });
    let s = await sheetOn(fx, BONGANI, 'iv-cap', STITLE, false);
    await expect(lineIn(s)).toHaveText(LINE(NAME));
    await cancelOf(s).click();
    // In the app (no page load), as a person moves from one record to the next: the record's own state must follow the candidate.
    s = await sheetOn(fx, TENDAI, 'iv-t', FW.title('Tendai', 'Ncube'), false, true);
    await expect(page.getByText(ADVICE), 'Tendai: no line').toHaveCount(0);
    await cancelOf(s).click();
    s = await sheetOn(fx, BONGANI, 'iv-cap', STITLE, false, true);
    await expect(lineIn(s), 'Bongani again: his line').toHaveText(LINE(NAME));
  });
});

// ---------------------------------------------------------------- The panel member's own page
type PFx = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; own: OwnFake | null; requests: Requests; appOrigin: string; deciders: Deciders };
const PIV = 'iv-own-302';
const PTITLE = OW.title('Bongani', 'Mthembu');
const LERATO = 'lerato.mokoena@sunbird-bakery.co.za';
function putIv(fx: PFx, extra: Partial<OwnIv> = {}): OwnIv {
  return fx.own!.put({
    id: PIV, company: 'A', first: 'Bongani', last: 'Mthembu', role: 'Fleet controller', type: 'TECHNICAL', at: sastS(18, 9), status: 'SCHEDULED', snapshot: SNAP,
    panel: [PANEL.employee.email, PANEL.manager.email, PANEL.hr.email, PEOPLE.adminA.email, LERATO], ...extra,
  });
}
async function signedIn(fx: PFx, who: Who): Promise<void> {
  await signInAs(fx.signIn, fx.cognito, fx.modules, fx.hire, who);
  await expect(fx.page).toHaveURL(who.lands!);
  await quiet(fx.page);
}
const pHeading = (page: Page) => page.getByRole('heading', { level: 1 });
const pSliders = (page: Page) => page.getByRole('slider');
const pRadios = (page: Page) => page.getByRole('radio');
const pNotes = (page: Page) => page.getByRole('textbox', { name: /^Notes/ });
const pSubmit = (page: Page) => page.getByRole('button', { name: OW.submit, exact: true });
const pCancel = (page: Page) => page.getByRole('button', { name: OW.cancel, exact: true });
const pDanger = (page: Page) => page.locator('.pp-section-message--danger');
async function pSettled(page: Page): Promise<void> {
  await expect(pHeading(page).filter({ hasText: /\S/ }).or(page.getByText(OW.notFound, { exact: true })).or(page.getByText(OW.loadFailed, { exact: true })).first()).toBeVisible();
  await expect(page.locator('.pp-skeleton')).toHaveCount(0);
}
async function pOpen(page: Page, id = PIV): Promise<void> {
  await page.goto(`/hire/feedback/${encodeURIComponent(id)}`);
  await pSettled(page);
}
/** The in-app jump the app makes for a link (no page load). */
const pInApp = (page: Page, path: string) => page.evaluate((x) => { history.pushState({}, '', x); dispatchEvent(new PopStateEvent('popstate', { state: {} })); }, path);
async function pFill(page: Page, scores: number[], decision: string, text?: string): Promise<void> {
  for (const [i, c] of SNAP.entries()) await page.getByRole('slider', { name: c.label, exact: true }).fill(String(scores[i]!));
  const i = DECISIONS.findIndex((d) => d.label === decision);
  await pRadios(page).nth(i).check({ force: true });
  if (text !== undefined) await pNotes(page).fill(text);
}
async function pHeld(page: Page): Promise<{ values: string[]; decision: string | null; notes: string }> {
  const values = await pSliders(page).evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
  const checked = await pRadios(page).evaluateAll((els) => els.findIndex((e) => (e as HTMLInputElement).checked));
  return { values, decision: checked >= 0 ? DECISIONS[checked]!.label : null, notes: await pNotes(page).inputValue() };
}
const pNoForm = async (page: Page) => {
  await expect(pSliders(page)).toHaveCount(0);
  await expect(pSubmit(page)).toHaveCount(0);
  await expect(pNotes(page)).toHaveCount(0);
};
const pLayout = async (page: Page) => {
  const n = await boxOf(pNotes(page));
  const c = await boxOf(pSubmit(page));
  return c.y - (n.y + n.h);
};
const ALREADY = { status: 409, body: { error: 'Conflict', code: 'ALREADY_SCORED' } };

test.describe('AC-5 The panel member\'s page shows the line on the form only', () => {
  test.beforeEach(noBackendOnly);

  pageTest('AC-5 With a name, the form shows exactly "Scores are advice. {name} decides." once, after Notes and before the buttons and the failure line, whole and readable', async ({ page, signIn, cognito, modules, hire, own, requests, appOrigin, deciders }) => {
    const fx: PFx = { page, signIn, cognito, modules, hire, own, requests, appOrigin, deciders };
    putIv(fx);
    deciders.set(PIV, NAME);
    await signedIn(fx, PANEL.employee);
    await pOpen(page);
    await expect(pHeading(page)).toHaveText(PTITLE);
    const line = page.getByText(ADVICE);
    await expect(line).toHaveCount(1);
    await expect(line).toHaveText(LINE(NAME));
    await whole(line, 'the line');
    expect([await before(pNotes(page), line), await before(line, pCancel(page)), await before(line, pSubmit(page))], 'after Notes, before Cancel and Submit').toEqual([true, true, true]);
    const n = await boxOf(pNotes(page));
    const l = await boxOf(line);
    const b = await boxOf(pSubmit(page));
    expect([l.y >= n.y + n.h - 1, l.y + l.h <= b.y + 1], 'drawn between Notes and the buttons').toEqual([true, true]);
    await pFill(page, [4, 2, 5], 'No', 'kept');
    own!.refuse('POST', { status: 500 });
    await pSubmit(page).click();
    await expect(pDanger(page)).toHaveText(OW.saveFail);
    expect(await before(line, pDanger(page)), 'before the failure line').toBe(true);
    await expect(line).toHaveText(LINE(NAME));
  });

  pageTest('AC-5 No line, and no leftover gap, when decider_name is missing, null, empty, spaces only, a number or a list', async ({ page, signIn, cognito, modules, hire, own, requests, appOrigin, deciders }) => {
    test.setTimeout(120_000);
    const fx: PFx = { page, signIn, cognito, modules, hire, own, requests, appOrigin, deciders };
    putIv(fx);
    await signedIn(fx, PANEL.employee);
    let baseline: number | null = null;
    for (const [label, v] of HIDDEN) {
      deciders.set(PIV, v);
      await pInApp(page, '/start');
      await expect(page).toHaveURL(/\/start$/);
      await pInApp(page, `/hire/feedback/${PIV}`);
      await pSettled(page);
      await expect(pSubmit(page), `${label}: the form`).toBeVisible();
      await expect(page.getByText(ADVICE), `${label}: no line`).toHaveCount(0);
      expect(await page.locator('body').innerText(), `${label}: no word of it`).not.toMatch(/advice|decides|\b42\b|null|undefined|\[object/i);
      expect(await emptyBetween(page.locator('body'), pNotes(page), pCancel(page)), `${label}: no empty box left between Notes and the buttons`).toEqual([]);
      const gap = await pLayout(page);
      baseline ??= gap;
      expect(gap, `${label}: Notes to the buttons as with no key`).toBe(baseline);
    }
  });

  pageTest('AC-5 Not in any other state, even when the answer names someone: not started, already given, closed (not found), unknown or another company\'s interview, a load failure, and the thank-you after sending', async ({ page, signIn, cognito, modules, hire, own, requests, appOrigin, deciders }) => {
    test.setTimeout(120_000);
    const fx: PFx = { page, signIn, cognito, modules, hire, own, requests, appOrigin, deciders };
    const x = putIv(fx);
    own!.put({ id: 'iv-302-later', company: 'A', first: 'Bongani', last: 'Mthembu', role: 'Fleet controller', type: 'TECHNICAL', at: sastS(25, 9), status: 'SCHEDULED', snapshot: SNAP, panel: [PANEL.employee.email] });
    own!.put({ id: 'iv-302-given', company: 'A', first: 'Bongani', last: 'Mthembu', role: 'Fleet controller', type: 'TECHNICAL', at: sastS(17, 9), status: 'SCHEDULED', snapshot: SNAP, panel: [PANEL.employee.email, LERATO],
      votes: new Map([[PANEL.employee.email.toLowerCase(), { scores: { forklift_safety: 4, route_planning: 3, customer_care: 4 }, rating: 'YES' }]]) });
    own!.put({ id: 'iv-302-closed', company: 'A', first: 'Bongani', last: 'Mthembu', role: 'Fleet controller', type: 'TECHNICAL', at: sastS(16, 9), status: 'CANCELLED', snapshot: SNAP, panel: [PANEL.employee.email] });
    own!.put({ id: 'iv-302-b', company: 'B', first: 'Mandla', last: 'Cele', role: 'Driver', type: 'TECHNICAL', at: sastS(16, 9), status: 'SCHEDULED', snapshot: SNAP, panel: [PANEL.employee.email] });
    for (const id of [PIV, 'iv-302-later', 'iv-302-given', 'iv-302-closed', 'iv-302-b', 'iv-302-none']) deciders.set(id, NAME);
    await signedIn(fx, PANEL.employee);
    const states: Array<[string, string, () => Promise<void>]> = [
      ['not started', 'iv-302-later', async () => { await expect(page.getByText(OW.notStarted, { exact: true })).toBeVisible(); }],
      ['already given', 'iv-302-given', async () => { await expect(page.getByText('Yes · 3.7 out of 5', { exact: true })).toBeVisible(); }],
      ['closed', 'iv-302-closed', async () => { await expect(page.getByText(OW.notFound, { exact: true })).toBeVisible(); }],
      ['another company\'s', 'iv-302-b', async () => { await expect(page.getByText(OW.notFound, { exact: true })).toBeVisible(); }],
      ['unknown', 'iv-302-none', async () => { await expect(page.getByText(OW.notFound, { exact: true })).toBeVisible(); }],
    ];
    for (const [label, id, check] of states) {
      await pInApp(page, '/start');
      await pInApp(page, `/hire/feedback/${id}`);
      await pSettled(page);
      await check();
      await pNoForm(page);
      await expect(page.getByText(ADVICE), `${label}: no line`).toHaveCount(0);
    }
    own!.refuse('GET', { status: 500 });
    await pInApp(page, '/start');
    await pInApp(page, `/hire/feedback/${PIV}`);
    await expect(page.getByText(OW.loadFailed, { exact: true })).toBeVisible();
    await expect(page.getByText(ADVICE), 'load failure: no line').toHaveCount(0);
    await page.getByRole('button', { name: OW.tryAgain, exact: true }).click();
    await expect(page.getByText(ADVICE), 'the form after Try again: the line').toHaveText(LINE(NAME));
    await pFill(page, [3, 3, 3], 'Yes');
    await pSubmit(page).click();
    await expect(page.getByText(OW.done, { exact: true })).toBeVisible();
    await expect(page.getByText(ADVICE), 'thank-you: no line').toHaveCount(0);
    expect(x.votes.size, 'the vote was kept').toBe(1);
  });

  pageTest('AC-5 Never on the guest page: a guest link answer that names someone (decider_name, as no server sends it today) shows no decider line, on the form or before the start', async ({ page, deciders }) => {
    void deciders;
    for (const open of [true, false]) {
      await page.unroute('**/v1/scoring-links/**').catch(() => undefined);
      await page.route('**/v1/scoring-links/**', (route) => route.request().method() === 'OPTIONS'
        ? route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS' } })
        : route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify({
          candidate_first: 'Bongani', candidate_last: 'Mthembu', role_title: 'Fleet controller', interview_type: 'TECHNICAL', interview_at: open ? sastS(18, 9) : sastS(25, 9),
          criteria: SNAP, expires_at: sastS(30, 9), open, decider_name: NAME, hiring_manager_name: NAME,
        }) }));
      await page.goto('/score#token=nh302guesttoken');
      await expect(page.getByRole('heading', { name: PTITLE })).toBeVisible();
      if (open) await expect(page.getByRole('slider').first()).toBeVisible();
      await expect(page.getByText(ADVICE), `guest page (${open ? 'form' : 'before the start'}): no line`).toHaveCount(0);
      expect(await page.locator('body').innerText(), 'and no name').not.toContain(NAME);
    }
  });
});

test.describe('AC-7 After 409 ALREADY_SCORED the page reads the interview once more', () => {
  test.beforeEach(noBackendOnly);

  const outcomes: Array<[string, (x: OwnIv, fx: PFx) => void, 'given' | 'notStarted' | 'notFound' | 'form']> = [
    ['the read says GIVEN (the vote was kept after all)', (x) => { x.votes.set(PANEL.employee.email.toLowerCase(), { scores: { forklift_safety: 4, route_planning: 3, customer_care: 4 }, rating: 'YES' }); }, 'given'],
    ['the read says NOT_STARTED', (x) => { x.at = sastS(25, 9); }, 'notStarted'],
    ['the read says CLOSED', (x) => { x.status = 'CANCELLED'; }, 'notFound'],
    ['the read answers 404', (_x, fx) => { fx.own!.refuse('GET', { status: 404, body: { error: 'Not found' } }); }, 'notFound'],
    ['the read answers 403', (_x, fx) => { fx.own!.refuse('GET', { status: 403, body: { error: 'Forbidden' } }); }, 'notFound'],
    ['the read still gives the form', () => undefined, 'form'],
    ['the read fails (500)', (_x, fx) => { fx.own!.refuse('GET', { status: 500 }); }, 'form'],
    ['the read fails (dropped connection)', (_x, fx) => { fx.own!.refuse('GET', { abort: true }); }, 'form'],
  ];
  for (const [label, arrange, want] of outcomes) {
    pageTest(`AC-7 ${label}: exactly one more read, then ${want === 'form' ? 'the form keeps the typed scores, Decision and notes and shows the save-failure line' : `the ${want} state, no failure line`}`, async ({ page, signIn, cognito, modules, hire, own, requests, appOrigin, deciders }) => {
      const fx: PFx = { page, signIn, cognito, modules, hire, own, requests, appOrigin, deciders };
      const x = putIv(fx);
      deciders.set(PIV, NAME);
      await signedIn(fx, PANEL.employee);
      await pOpen(page);
      await pFill(page, [4, 2, 5], 'No', 'Typed before the conflict');
      const typed = await pHeld(page);
      const reads = own!.gets.length;
      own!.refuse('POST', ALREADY);
      arrange(x, fx);
      await pSubmit(page).click();
      await expect.poll(() => own!.gets.length, { message: 'one more read' }).toBe(reads + 1);
      if (want === 'form') {
        await expect(pDanger(page)).toHaveText(OW.saveFail);
        await expect(pDanger(page)).toHaveCount(1);
        expect(await pHeld(page), 'the typed values stay').toEqual(typed);
        await expect(page.getByText(ADVICE), 'the form keeps its line').toHaveText(LINE(NAME));
      } else {
        if (want === 'given') await expect(page.getByText('Yes · 3.7 out of 5', { exact: true })).toBeVisible();
        if (want === 'notStarted') await expect(page.getByText(OW.notStarted, { exact: true })).toBeVisible();
        if (want === 'notFound') await expect(page.getByText(OW.notFound, { exact: true })).toBeVisible();
        await pNoForm(page);
        await expect(pDanger(page), 'no failure line').toHaveCount(0);
        await expect(page.getByText(ADVICE)).toHaveCount(0);
      }
      await quiet(page);
      expect(own!.gets.length, 'exactly one more read, no second').toBe(reads + 1);
      expect(own!.gets.at(-1)!.path, 'the same read').toBe(`/v1/interviews/${PIV}`);
      if (want === 'form') {
        // Pressing again after another ALREADY_SCORED: again exactly one more read.
        own!.refuse('POST', ALREADY);
        await pSubmit(page).click();
        await expect.poll(() => own!.posts.length).toBe(2);
        await quiet(page);
        expect(own!.gets.length, 'one read per ALREADY_SCORED').toBe(reads + 2);
      }
    });
  }

  pageTest('AC-7 Every other refusal makes no extra read and shows what it showed before: 409 NOT_STARTED, ALREADY_DONE, NOT_ALLOWED_NOW, 400, 403, 404, 500 and a dropped connection', async ({ page, signIn, cognito, modules, hire, own, requests, appOrigin, deciders }) => {
    test.setTimeout(120_000);
    const fx: PFx = { page, signIn, cognito, modules, hire, own, requests, appOrigin, deciders };
    putIv(fx);
    await signedIn(fx, PANEL.employee);
    await pOpen(page);
    await pFill(page, [4, 2, 5], 'No', 'kept');
    const typed = await pHeld(page);
    const reads = own!.gets.length;
    const refusals: Array<[string, { status?: number; body?: unknown; abort?: boolean }, string]> = [
      ['409 NOT_STARTED', { status: 409, body: { error: 'Conflict', code: 'NOT_STARTED' } }, OW.notStarted],
      ['409 ALREADY_DONE', { status: 409, body: { error: 'Conflict', code: 'ALREADY_DONE' } }, OW.saveFail],
      ['409 NOT_ALLOWED_NOW', { status: 409, body: { error: 'Conflict', code: 'NOT_ALLOWED_NOW' } }, OW.saveFail],
      ['400', { status: 400, body: { error: 'Bad request', code: 'INVALID_SCORES' } }, OW.saveFail],
      ['403', { status: 403, body: { error: 'Forbidden' } }, OW.saveFail],
      ['404', { status: 404, body: { error: 'Not found' } }, OW.saveFail],
      ['500', { status: 500, body: { error: 'Internal error' } }, OW.saveFail],
      ['a dropped connection', { abort: true }, OW.saveFail],
    ];
    for (const [label, r, words] of refusals) {
      own!.refuse('POST', r);
      await pSubmit(page).click();
      await expect(pDanger(page), label).toHaveText(words);
      expect(await pHeld(page), `${label}: the form keeps what was typed`).toEqual(typed);
    }
    await quiet(page);
    expect(own!.gets.length, 'no extra read').toBe(reads);
  });

  sheetTest('AC-7 HR\'s sheet is unchanged: a 409 ALREADY_SCORED there shows the save-failure line, keeps what was typed and reads nothing more', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, deciders }) => {
    const fx: SFx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, deciders };
    await enter(page, signIn, cognito, modules, hire, PEOPLE.recruiterA);
    const s = await sheetOn(fx);
    await fillSheet(s, FILL);
    const typed = await heldIn(s);
    await quiet(page);
    const lists = interviews!.calls.length;
    voter!.refuse({ status: 409, body: { error: 'Conflict', code: 'ALREADY_SCORED' } });
    await submitOf(s).click();
    await expect(dangerOf(s)).toBeVisible();
    expect(await heldIn(s)).toEqual(typed);
    await quiet(page);
    expect(interviews!.calls.length, 'no list read').toBe(lists);
  });
});

test.describe('AC-9 Guard tests (hold on develop today)', () => {
  test.beforeEach(noBackendOnly);

  pageTest('AC-9 C06 An Admin-only panel member who opens /hire/feedback/{id} signed out signs in and comes back to it, with the form', async ({ page, signIn, cognito, modules, hire, own, requests, appOrigin, deciders }) => {
    const fx: PFx = { page, signIn, cognito, modules, hire, own, requests, appOrigin, deciders };
    putIv(fx);
    const who = PEOPLE.adminA;
    expect(who.groups, 'Admin only').toEqual(['admin']);
    if (cognito!.subOf(who.email) === undefined) cognito!.addAccount(who);
    modules!.assign(who.email, who.company);
    hire!.assign(who);
    await page.goto(`/hire/feedback/${PIV}`);
    await expect(page).toHaveURL(`/sign-in?returnUrl=${encodeURIComponent(`/hire/feedback/${PIV}`)}`);
    await signIn.signInAs(who);
    await expect(page, 'back on the page, not the Admin home').toHaveURL(`/hire/feedback/${PIV}`);
    await pSettled(page);
    await expect(pHeading(page)).toHaveText(PTITLE);
    await expect(pSubmit(page)).toBeVisible();
    expect(own!.gets.at(-1)!.email, 'read with the Admin\'s own sign-in').toBe(who.email);
  });

  pageTest('AC-9 C07 A types notes, signs out; B of the same company on the same interview signs in on the same tab (no reload) and opens it: B\'s form is empty (no scores, no Decision, no notes of A\'s)', async ({ page, signIn, cognito, modules, hire, own, requests, appOrigin, deciders }) => {
    const fx: PFx = { page, signIn, cognito, modules, hire, own, requests, appOrigin, deciders };
    putIv(fx);
    await signedIn(fx, PANEL.employee);
    await pInApp(page, `/hire/feedback/${PIV}`);
    await pSettled(page);
    await expect(pSubmit(page)).toBeVisible();
    await expect(pSliders(page)).toHaveCount(SNAP.length);
    const fresh = await pHeld(page);
    await pFill(page, [5, 1, 4], 'Strong yes', 'A-only private note');
    await pInApp(page, '/start');
    await expect(page).toHaveURL(/\/start$/);
    await avatarButton(page).dispatchEvent('click');
    await page.getByRole('menuitem', { name: 'Sign out', exact: true }).dispatchEvent('click');
    await expect(page).toHaveURL(/\/sign-in/);
    await page.evaluate(() => { (window as unknown as { __sameTab: boolean }).__sameTab = true; });
    const b = PANEL.manager;
    if (cognito!.subOf(b.email) === undefined) cognito!.addAccount(b);
    modules!.assign(b.email, b.company);
    hire!.assign(b);
    await signIn.signInAs(b);
    await expect(page).toHaveURL(b.lands!);
    await pInApp(page, `/hire/feedback/${PIV}`);
    await pSettled(page);
    expect(await page.evaluate(() => (window as unknown as { __sameTab?: boolean }).__sameTab), 'the same page, never loaded again').toBe(true);
    await expect(pSubmit(page)).toBeVisible();
    await expect(pSliders(page)).toHaveCount(SNAP.length);
    expect(await pHeld(page), 'B starts from an empty form').toEqual(fresh);
    expect(await page.locator('body').innerText()).not.toContain('A-only private note');
    expect(own!.gets.at(-1)!.email, 'B\'s read, with B\'s sign-in').toBe(b.email);
  });

  pageTest('AC-9 K08 K09 The page: each opening sends a new request key (one key for every press of one opening); no key carries or is made from the interview id', async ({ page, signIn, cognito, modules, hire, own, requests, appOrigin, deciders }) => {
    const fx: PFx = { page, signIn, cognito, modules, hire, own, requests, appOrigin, deciders };
    putIv(fx);
    await signedIn(fx, PANEL.employee);
    test.setTimeout(120_000);
    for (let n = 0; n < 3; n++) {
      await pInApp(page, '/start');
      await expect(page).toHaveURL(/\/start$/);
      await quiet(page);
      await pInApp(page, `/hire/feedback/${PIV}`);
      await pSettled(page);
      await expect(pSliders(page), `opening ${n + 1}: the form`).toHaveCount(SNAP.length);
      await pFill(page, [3, 3, 3], 'Yes');
      for (let k = 0; k < 2; k++) {
        own!.refuse('POST', { status: 500 });
        await pSubmit(page).click();
        await expect(pDanger(page)).toHaveText(OW.saveFail);
      }
    }
    const keys = own!.posts.map((p) => p.idempotencyKey);
    expect(keys.every((k) => typeof k === 'string' && k.length > 0), 'every press sends a key').toBe(true);
    expect([keys[0] === keys[1], keys[2] === keys[3], keys[4] === keys[5]], 'one key for the presses of one opening').toEqual([true, true, true]);
    expect(new Set([keys[0], keys[2], keys[4]]).size, 'a new key for each opening').toBe(3);
    madeFrom(keys as string[], PIV);
  });

  sheetTest('AC-9 K08 K09 HR\'s sheet: each opening sends a new request key; no key carries or is made from the interview id', async ({ page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, deciders }) => {
    const fx: SFx = { page, signIn, cognito, modules, hire, record, events, interviews, sched, closer, voter, deciders };
    await enter(page, signIn, cognito, modules, hire, PEOPLE.recruiterA);
    sched!.set(BONGANI, [capIv('iv-cap')], { done: 1, total: 3 });
    for (let n = 0; n < 3; n++) {
      const s = await sheetOn(fx, BONGANI, 'iv-cap', STITLE, false);
      await fillSheet(s, FILL);
      voter!.refuse({ status: 500, body: { error: 'Internal error' } });
      await submitOf(s).click();
      await expect(dangerOf(s)).toBeVisible();
      await cancelOf(s).click();
      await expect(s).toHaveCount(0);
    }
    const keys = voter!.posts.map((p) => p.idempotencyKey);
    expect(keys.every((k) => typeof k === 'string' && k.length > 0), 'every press sends a key').toBe(true);
    expect(new Set(keys).size, 'a new key for each opening').toBe(3);
    madeFrom(keys as string[], 'iv-cap');
  });
});

/** No key holds the id, its reverse, or a common hash or encoding of it (hex or base64 of sha1, sha256, md5). */
function madeFrom(keys: string[], id: string): void {
  const forms = [id, [...id].reverse().join(''), Buffer.from(id).toString('base64'), Buffer.from(id).toString('base64url'), Buffer.from(id).toString('hex')];
  for (const alg of ['sha1', 'sha256', 'md5']) { const h = createHash(alg).update(id); const d = h.digest(); forms.push(d.toString('hex'), d.toString('base64'), d.toString('base64url')); }
  for (const k of keys) {
    const low = k.toLowerCase().replace(/-/g, '');
    expect.soft(forms.filter((f) => f.length >= 8 && (low.includes(f.toLowerCase().replace(/-/g, '').slice(0, 16)) || k.includes(f.slice(0, 16)))), `${k}: not made from ${id}`).toEqual([]);
  }
}

// ================================================================ AC-10 pepla-dev (the one dev test)
test.describe('AC-10 pepla-dev', () => {
  test('AC-10 pepla-dev seed: seed-dev.py\'s seed_nh302, run against a recording fake, removes every row under each candidate and writes one per width: MID level, the hm-it login as hiring manager, one TECHNICAL interview SCHEDULED and already started, the dev panel login its only panel person, no vote; main() passes the panel and hm-it logins', async ({}, testInfo) => {
    once(testInfo.project.name);
    const ids = DEV_IDS();
    expect(Object.keys(ids).sort(), 'one per width').toEqual(['desktop-1280', 'phone-390']);
    const flat = Object.values(ids);
    expect(new Set(flat.map((d) => d.candidate)).size).toBe(2);
    expect(new Set(flat.map((d) => d.interview)).size).toBe(2);
    const others = ['rec-ui-03/dev-ids-own.json', 'rec-ui-03-read/dev-ids.json', 'rec-ui-03/dev-ids-capture.json'].map((f) => readFileSync(join(__dirname, 'support', f), 'utf8')).join('\n');
    for (const d of flat) expect([others.includes(d.candidate), others.includes(d.interview)], `${d.interview}: ids no other test uses`).toEqual([false, false]);
    const repo = join(__dirname, '..', '..', '..');
    const out = execFileSync('python3', ['-I', join(__dirname, 'support', 'nh-302', 'seed-run.py'), join(repo, 'scripts', 'ci', 'seed-dev.py')], { encoding: 'utf8', timeout: 60_000 });
    const run = JSON.parse(out) as { calls: [string, string, any][]; main_calls: [string, string[]][] };
    const S = (v: any) => v?.S;
    for (const d of flat) {
      const pk = `CANDIDATE#${d.candidate}`;
      const mine = run.calls.filter((c) => c[0] === 'Query' ? c[2] === pk : S(c[2]?.PK) === pk);
      expect(mine.map((c) => c[0]), `${d.candidate}: read every row, remove each, then write`).toEqual(['Query', 'DeleteItem', 'PutItem', 'PutItem', 'PutItem']);
      const puts = mine.filter((c) => c[0] === 'PutItem').map((c) => c[2]);
      const saga = puts.find((p) => S(p.SK) === 'SAGA');
      const ivRow = puts.find((p) => S(p.SK) === `INTERVIEW#${d.interview}`);
      expect.soft([S(saga?.positionLevel), S(saga?.hiringManagerId), S(saga?.firstName), S(saga?.lastName), S(saga?.tenant_id), saga?.settingVersions], `${d.candidate}: the candidate`).toEqual(['MID', 'sub-hm', d.firstName, d.lastName, 'tenant-a', undefined]);
      expect.soft([S(ivRow?.status), S(ivRow?.interviewType), ivRow?.panelMemberIds, ivRow?.votesSubmitted?.N, ivRow?.criteria_snapshot?.L?.length > 0], `${d.interview}: the interview`).toEqual(['SCHEDULED', 'TECHNICAL', { L: [{ S: 'sub-panel' }] }, '0', true]);
      const started = Date.parse(S(ivRow?.scheduledAt) ?? '');
      expect.soft(Date.now() - started > 3600_000 && Date.now() - started < 3 * 86400_000, `${d.interview}: already started (${S(ivRow?.scheduledAt)})`).toBe(true);
      expect.soft(puts.some((p) => /^VOTE/.test(S(p.SK) ?? '') || p.guest_email || p.guest_link_hash), 'no vote, no guest').toBe(false);
    }
    expect(run.main_calls, 'main() calls it once, with the dev panel login (employee) and the hm-it login').toEqual([['seed_nh302', ['ddb', 'tid', 'employee_sub', 'hm_it_sub']]]);
  });

  test('AC-10 @pepla-dev The dev panel login opens its width\'s seeded interview at /hire/feedback/{id} and sees "Scores are advice. {name} decides." with the hm-it login\'s given and family name from the pool; it only opens, never votes', async ({ page, signIn, employee, request }) => {
    test.skip(!ON_DEV, 'AC-10 runs on pepla-dev only.');
    test.setTimeout(3 * 60_000);
    const dev = DEV_IDS()[test.info().project.name];
    if (!dev) throw new Error(`support/nh-302/dev-ids.json has no entry for ${test.info().project.name}`);
    const env = devEnv();
    const { name, tenant } = await devName(request, env.region, env.clientId);
    expect(tenant, 'the hm-it login carries its company').not.toBe('');
    const decider = activeDecider(tenant, 'MID', env.region);
    expect(decider, 'dev\'s active REJECTION_RULES must name HR_OR_HM as the MID decider for this test to mean anything (a saved version changed it): fix the setting or the seeded level').toBe('HR_OR_HM');
    await signIn.open();
    await signIn.signInAs(employee);
    await expect(page).toHaveURL(/\/start$/);
    await page.goto(`/hire/feedback/${dev.interview}`);
    await pSettled(page);
    await expect(pHeading(page)).toHaveText(OW.title(dev.firstName, dev.lastName));
    await expect(pSubmit(page), 'the form (the seeded interview started, no vote)').toBeVisible();
    await expect(page.getByText(ADVICE)).toHaveText(LINE(name));
  });
});
