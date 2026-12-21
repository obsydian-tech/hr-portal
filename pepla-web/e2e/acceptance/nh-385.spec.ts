import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { devEnv } from './support/ten-02/dev';
import {
  A, B, CAND, EXPECTED, PLANT, REPO, TABLE, VOTE_KEYS, WHO, awsCalls, bodyOf, configCalls, describe, eventsIn, historyAs, logLines, recordAs, settingTypes,
  statusOf, tables, withNewDeciderVersion, withSaga, type FailTable, type Run, type Tables, type Who,
} from './support/nh-385/world';

/**
 * NH-385 · History and score fields reach only people who may decide (history route cut, panel score cut). Red.
 * Lock acceptance-lock/nh-385: AC-1 to AC-13 of /mnt/project-files/onboarding-cards/specs/NH-385.md (spec check passed in two rounds,
 * 19 Dec 2026). Where the spec is silent, cards/nh-385.md says what these tests take (T-385.1 up).
 *
 * AC-1 to AC-10 run the real getCandidateEvents and getCandidate handlers, each call in a fresh Node process, against a fake AWS
 * (support/nh-385/world.ts and fake-aws/), at a fixed world. AC-11 and AC-12 read files and run the shared pins checker. Nothing here
 * calls AWS, Bedrock or any AI service before merge. AC-13 is the one pepla-dev test (D-385.7: a new permission).
 *
 * Callers: R = Recruiter of A; M = hiring manager of K1 and K2 (manager only); P = panel member of K1 and K2 (an employee); MB = company B's
 * hiring manager of KB. K1 is JUNIOR (A's decider HR_ONLY: M may not decide), K2 SENIOR (HR_OR_HM: M may decide), KB JUNIOR (B: HR_ONLY).
 *
 * The cut is checked against an oracle written here from the spec (rules 2 and 2b: `cutForNonDecider`, `voteCut`), applied to what develop
 * e999ede answered (support/nh-385/expected-develop.json, recorded by running develop's handlers, never the build).
 *
 * Planned green before the build (guards against cutting too much): AC-2's other rows, AC-3, AC-4. Every other test fails on develop.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const K1 = CAND.k1;
const K2 = CAND.k2;
const KB = CAND.kb;
const NAME: Record<string, string> = { [K1]: 'K1 (JUNIOR)', [K2]: 'K2 (SENIOR)', [KB]: 'KB (company B, JUNIOR)' };
const FAIL_MESSAGE = 'ZZ-NH385-DENIED-MESSAGE not authorized to perform dynamodb:Query on talent-flow-config';
const STAGES = ['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER', 'HIRED', 'NOT_HIRED'] as const;

function ok(r: Run, how: string): any {
  expect(r.error, `${how}: the handler does not throw (${r.error?.name}: ${r.error?.message})`).toBeUndefined();
  expect(statusOf(r as any), `${how}: 200 (${String(r.response?.body ?? '').slice(0, 300)})`).toBe(200);
  return bodyOf(r as any) ?? {};
}
const dev = (route: 'history' | 'record', who: string, k: string) => {
  const b = EXPECTED.bodies[`main:${route}:${who}:${k}`];
  if (!b) throw new Error(`no recorded develop answer for main:${route}:${who}:${k}`);
  return structuredClone(b);
};
const devCalls = (route: 'history' | 'record', who: string, k: string) => [...(EXPECTED.calls[`main:${route}:${who}:${k}`] ?? [])];

// ---------------------------------------------------------------- the oracle (spec rules 2 and 2b), applied to develop's answers

/** Rule 2b on one value: the vote keys out at every depth, `result` out unless exactly COMPLETED. */
function voteCutValue(v: any): any {
  if (Array.isArray(v)) return v.map(voteCutValue);
  if (v && typeof v === 'object') {
    const out: Record<string, any> = {};
    for (const [k, x] of Object.entries(v)) {
      if ((VOTE_KEYS as readonly string[]).includes(k)) continue;
      if (k === 'result' && x !== 'COMPLETED') continue;
      out[k] = voteCutValue(x);
    }
    return out;
  }
  return v;
}
/** Rule 2b on a history answer: every row's detail cut; a detail that is text (not JSON) becomes null. */
function voteCut(body: any): any {
  const out = structuredClone(body);
  out.events = eventsIn(out).map((e: any) => (!('detail' in e) ? e : { ...e, detail: typeof e.detail === 'string' ? null : voteCutValue(e.detail) }));
  return out;
}
/** Rule 2 on a history answer: the move to Not hired has no person and no reason; CandidateNotHired has no actor and no detail.by. Plus 2b. */
function cutForNonDecider(body: any): any {
  const out = structuredClone(body);
  out.events = eventsIn(out).map((e: any) => {
    if (e.eventType === 'CandidateNotHired') {
      const detail = e.detail && typeof e.detail === 'object' ? { ...e.detail } : e.detail;
      if (detail && typeof detail === 'object') delete detail.by;
      return { ...e, actor: null, by_name: null, detail };
    }
    if (e.to === 'NOT_HIRED') {
      const x = { ...e, by: null, actor: null, by_name: null };
      delete x.reason_code;
      delete x.reason;
      return x;
    }
    return e;
  });
  return voteCut(out);
}

/** Child lock nh-385.1 (NH-332 rule 1): for a panel member, the stage-history move from NOT_HIRED (the reopen) has by, actor and by_name null. */
function reopenCut(body: any): any {
  const out = structuredClone(body);
  out.events = eventsIn(out).map((e: any) => (e.eventType === 'CandidateMoved' && e.source === 'talent-flow.stage-history' && e.from === 'NOT_HIRED' ? { ...e, by: null, actor: null, by_name: null } : e));
  return out;
}

// ---------------------------------------------------------------- checks

/** Every key name at any depth, and every `result` value at any depth. */
function walk(v: unknown, keys = new Set<string>(), results: unknown[] = []): { keys: Set<string>; results: unknown[] } {
  if (Array.isArray(v)) v.forEach((x) => walk(x, keys, results));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { keys.add(k); if (k === 'result') results.push(x); walk(x, keys, results); }
  return { keys, results };
}
/** The text of company A's (or B's) cut people and planted values, none of which a cut answer may hold. */
function cutValues(c: string): string[] {
  const p = c === A ? { d1: WHO.D1, d2: WHO.D2, v: WHO.V } : { d1: WHO.D1B, d2: WHO.D2B, v: WHO.VB };
  return [p.d1.sub, p.d1.name, p.d2.sub, p.d2.name, p.v.sub, p.v.name, PLANT.vetoResult, `"${PLANT.errorResult}"`, PLANT.outcome, PLANT.reasonCode, PLANT.notHiredReason,
    String(PLANT.averageScore), String(PLANT.oldFinalScore), PLANT.textMarker];
}
/** Values a panel member never gets (the NH-255 hiding plus rule 2b); the reason code stays for a panel member (L-385.3, Q-385.1). */
function panelCutValues(): string[] {
  return [WHO.D1.sub, WHO.D1.name, WHO.D2.sub, WHO.D2.name, WHO.V.sub, PLANT.vetoResult, `"${PLANT.errorResult}"`, PLANT.outcome, PLANT.notHiredReason,
    String(PLANT.averageScore), String(PLANT.oldFinalScore), PLANT.textMarker];
}
function noneOf(text: string, values: string[], how: string): void {
  for (const v of values) {
    const at = text.indexOf(v);
    expect.soft(at, `${how}: "${v}" is nowhere in the answer${at >= 0 ? ` (…${text.slice(Math.max(0, at - 80), at + 80)}…)` : ''}`).toBe(-1);
  }
}
/** Rule 2b holds on a whole answer: no vote key at any depth, no result other than COMPLETED, no detail left as text. */
function noVoteFacts(body: any, how: string): void {
  const { keys, results } = walk(body);
  for (const k of VOTE_KEYS) expect.soft(keys.has(k), `${how}: no ${k} key at any depth`).toBe(false);
  expect.soft(results.filter((x) => x !== 'COMPLETED'), `${how}: no result other than COMPLETED at any depth`).toEqual([]);
  expect.soft(eventsIn(body).filter((e: any) => typeof e.detail === 'string').map((e: any) => e.eventType), `${how}: no detail is left as text`).toEqual([]);
}
const notHiredMove = (body: any) => eventsIn(body).find((e: any) => e.to === 'NOT_HIRED');
const isCutHistory = (body: any) => { const m = notHiredMove(body); return !!m && m.by === null && !('reason_code' in m); };

// ---------------------------------------------------------------- AC-1 to AC-12, before merge

test.describe('NH-385 · the history gives a hiring manager who may not decide no decider, no reason, no result and no score; a panel member loses the result and score', () => {
  test('AC-1 Cut for a non-decider: M reads K1\'s history; the Not hired move has no person and no reason, CandidateNotHired has no actor and no detail.by, no vote fact at any depth, the text detail is null, and no cut value is anywhere in the body', async ({}, ti) => {
    once(ti.project.name);
    // Positive control: develop gives M every cut value on K1, so the planted world really carries them.
    const was = JSON.stringify(dev('history', 'M', K1));
    // (D1 and V are never looked up, so their names are on no develop answer; their ids are.)
    for (const v of cutValues(A).filter((x) => x !== WHO.D1.name && x !== WHO.V.name)) expect(was.includes(v), `positive control: develop's answer to M on K1 holds "${v}"`).toBe(true);
    const body = ok(historyAs('M', K1), 'M reads K1\'s history');
    const move = notHiredMove(body);
    expect(move, 'the move to Not hired is still a row').toBeTruthy();
    expect.soft([move?.by, move?.actor, move?.by_name], 'the move to Not hired: by, actor and by_name are null').toEqual([null, null, null]);
    expect.soft(['reason_code', 'reason'].filter((k) => k in (move ?? {})), 'the move to Not hired: no reason_code and no reason key').toEqual([]);
    const nh = eventsIn(body).find((e: any) => e.eventType === 'CandidateNotHired');
    expect(nh, 'the CandidateNotHired row is still there').toBeTruthy();
    expect.soft(nh?.actor, 'CandidateNotHired: actor is null').toBeNull();
    expect.soft(nh?.detail && typeof nh.detail === 'object' && 'by' in nh.detail, 'CandidateNotHired: no detail.by').toBe(false);
    noVoteFacts(body, 'M on K1');
    const today = eventsIn(body).find((e: any) => e.eventType === 'VotingCompleted' && e.detail?.interviewId === 'iv-385-vote');
    expect.soft([today?.detail?.result, today?.detail?.votesSubmitted], 'the today-shape VotingCompleted keeps result COMPLETED and votesSubmitted').toEqual(['COMPLETED', PLANT.votesSubmitted]);
    const text = eventsIn(body).find((e: any) => e.eventType === 'SentimentCaptured');
    expect.soft(text && 'detail' in text ? text.detail : 'absent', 'the plain-text detail is null (not dropped, not kept)').toBeNull();
    noneOf(JSON.stringify(body), cutValues(A), 'M on K1');
  });

  test('AC-2 Only those parts move: every other row and key of M\'s K1 history equals what a deciding manager gets for the same shape (develop\'s answer with rules 2 and 2b applied); row count and order unchanged', async ({}, ti) => {
    once(ti.project.name);
    const body = ok(historyAs('M', K1), 'M reads K1\'s history');
    const want = cutForNonDecider(dev('history', 'M', K1));
    const kinds = (b: any) => eventsIn(b).map((e: any) => `${e.eventType}:${e.to ?? ''}`);
    expect.soft(kinds(body), 'the same rows in the same order').toEqual(kinds(want));
    const ordinary = eventsIn(body).find((e: any) => e.to === 'INTERVIEW' && e.from === 'SCREENING');
    expect.soft([ordinary?.by, ordinary?.by_name, ordinary?.reason], 'R\'s ordinary move keeps by, by_name and reason').toEqual([WHO.R.sub, WHO.R.name, PLANT.moveReason]);
    const sys = eventsIn(body).find((e: any) => e.reason_code === 'STAGE_LIST_CHANGE');
    expect.soft(sys?.by, 'the STAGE_LIST_CHANGE system move keeps its code and its by').toBe('migrate-stages');
    const reopen = eventsIn(body).find((e: any) => e.from === 'NOT_HIRED');
    expect.soft([reopen?.by, reopen?.by_name, reopen?.reason], 'the reopen row keeps R as by and its reason').toEqual([WHO.R.sub, WHO.R.name, PLANT.reopenReason]);
    const cancel = eventsIn(body).find((e: any) => e.eventType === 'INTERVIEW_CANCELLED');
    expect.soft(cancel?.detail?.reason_code, 'the interview cancel event keeps its reason_code').toBe(PLANT.cancelCode);
    expect.soft(body, 'the whole answer equals develop\'s with exactly rules 2 and 2b applied (deep equal)').toEqual(want);
  });

  test('AC-3 Kept for a decider: M reads K2\'s history (HR_OR_HM) and gets develop\'s answer, deep equal, the decider and every vote fact included', async ({}, ti) => {
    once(ti.project.name);
    expect(EXPECTED.recorded_on, 'the expected answers were recorded on develop e999ede').toBe('e999ede');
    const body = ok(historyAs('M', K2), 'M reads K2\'s history');
    expect.soft(notHiredMove(body)?.by, 'positive control: M on K2 still sees the confirmer').toBe(WHO.D2.sub);
    expect.soft(body, 'M on K2: the whole history equals develop\'s').toEqual(dev('history', 'M', K2));
  });

  test('AC-4 Recruiter unchanged: R\'s histories and records of K1 and K2 equal develop\'s, deep equal', async ({}, ti) => {
    once(ti.project.name);
    const t = tables();
    for (const k of [K1, K2]) {
      expect.soft(ok(historyAs('R', k, t), `R reads ${NAME[k]}'s history`), `R on ${NAME[k]}: history equals develop's`).toEqual(dev('history', 'R', k));
      expect.soft(ok(recordAs('R', k, t), `R opens ${NAME[k]}`), `R on ${NAME[k]}: record equals develop's`).toEqual(dev('record', 'R', k));
    }
  });

  test('AC-5 Panel member: P\'s histories of K1 and K2 equal develop\'s with only the vote cut (rule 2b); NH-255\'s hiding stays; P\'s records lose evaluationResult and finalScore and nothing else', async ({}, ti) => {
    once(ti.project.name);
    const t = tables();
    expect(dev('record', 'P', K1)['finalScore'], 'positive control: develop gives P the record\'s score').toBe(PLANT.recordScore);
    for (const k of [K1, K2]) {
      const h = ok(historyAs('P', k, t), `P reads ${NAME[k]}'s history`);
      noVoteFacts(h, `P on ${NAME[k]} (history)`);
      const m = notHiredMove(h);
      expect.soft([m?.by, m?.actor, m?.by_name], `P on ${NAME[k]}: the move to Not hired has no person (NH-255)`).toEqual([null, null, null]);
      noneOf(JSON.stringify(h), panelCutValues(), `P on ${NAME[k]} (history)`);
      // Child lock nh-385.1 (NH-332 rule 1): the panel member's reopen row (a stage-history move from NOT_HIRED) also has no person.
      expect.soft(h, `P on ${NAME[k]}: history equals develop's with only the vote cut and the reopen row's person cut (NH-332)`).toEqual(reopenCut(voteCut(dev('history', 'P', k))));
      const r = ok(recordAs('P', k, t), `P opens ${NAME[k]}`);
      expect.soft(['evaluationResult', 'finalScore'].filter((x) => x in r), `P on ${NAME[k]}: no evaluationResult and no finalScore key`).toEqual([]);
      noneOf(JSON.stringify(r), [PLANT.recordResult, String(PLANT.recordScore)], `P on ${NAME[k]} (record)`);
      const want = dev('record', 'P', k);
      delete want['evaluationResult'];
      delete want['finalScore'];
      expect.soft(r, `P on ${NAME[k]}: the record equals develop's without those two keys`).toEqual(want);
    }
  });

  test('AC-6 Decider per candidate, from the settings that candidate is held to, at all six stages: cut exactly when canDecide(M, candidate, its held decider) is false', async ({}, ti) => {
    once(ti.project.name);
    test.setTimeout(5 * 60_000);
    const base = tables();
    const flipped = tables({ [A]: { JUNIOR: 'HR_OR_HM', SENIOR: 'HR_ONLY', MID: 'HR_OR_HM' }, [B]: { JUNIOR: 'HR_ONLY' } });
    // Locked: A's active REJECTION_RULES becomes v2 (JUNIOR HR_OR_HM, SENIOR HR_ONLY); K1 and K2 are held to v1 (JUNIOR HR_ONLY, SENIOR HR_OR_HM).
    let locked = withNewDeciderVersion(base, A, { JUNIOR: 'HR_OR_HM', SENIOR: 'HR_ONLY' });
    for (const k of [K1, K2]) locked = withSaga(locked, k, { settingVersions: { REJECTION_RULES: 1 } });
    // Unlocked in that same world: the active v2 decides.
    const unlocked = withNewDeciderVersion(base, A, { JUNIOR: 'HR_OR_HM', SENIOR: 'HR_ONLY' });
    const cases: { world: string; t: Tables; k: string; decider: 'HR_ONLY' | 'HR_OR_HM' }[] = [
      { world: 'base', t: base, k: K1, decider: 'HR_ONLY' }, { world: 'base', t: base, k: K2, decider: 'HR_OR_HM' },
      { world: 'flipped active', t: flipped, k: K1, decider: 'HR_OR_HM' }, { world: 'flipped active', t: flipped, k: K2, decider: 'HR_ONLY' },
      { world: 'held to v1, v2 active', t: locked, k: K1, decider: 'HR_ONLY' }, { world: 'held to v1, v2 active', t: locked, k: K2, decider: 'HR_OR_HM' },
      { world: 'not held, v2 active', t: unlocked, k: K1, decider: 'HR_OR_HM' }, { world: 'not held, v2 active', t: unlocked, k: K2, decider: 'HR_ONLY' },
    ];
    for (const c of cases) {
      // The oracle: RA.canDecide for a manager who is the candidate's hiring manager is "decider === HR_OR_HM" (recruitment-access.mjs).
      const mayDecide = c.decider === 'HR_OR_HM';
      for (const stage of STAGES) {
        const t = withSaga(c.t, c.k, { currentStage: stage });
        const how = `${c.world}: M on ${NAME[c.k]} at ${stage} (held decider ${c.decider})`;
        const body = ok(historyAs('M', c.k, t), how);
        const want = mayDecide ? dev('history', 'M', c.k) : cutForNonDecider(dev('history', 'M', c.k));
        expect.soft(isCutHistory(body), `${how}: ${mayDecide ? 'kept' : 'cut'}`).toBe(!mayDecide);
        expect.soft(body, `${how}: equals develop's answer${mayDecide ? '' : ' with the cut applied'}`).toEqual(want);
      }
    }
  });

  test('AC-7 Settings failure is a 500, never a leak: a refused config read and a missing locked version give M 500 {"message":"Failed to retrieve candidate events"} with the error name only in the log; R and P are unchanged and read no settings', async ({}, ti) => {
    once(ti.project.name);
    const denied: FailTable = { table: TABLE.config, name: 'AccessDeniedException', message: FAIL_MESSAGE };
    const missing = withSaga(tables(), K1, { settingVersions: { REJECTION_RULES: 7 } });
    const runs: { how: string; r: Run; name: string; message: string }[] = [
      { how: 'config read refused, K1', r: historyAs('M', K1, tables(), {}, denied), name: 'AccessDeniedException', message: FAIL_MESSAGE },
      { how: 'config read refused, K2', r: historyAs('M', K2, tables(), {}, denied), name: 'AccessDeniedException', message: FAIL_MESSAGE },
      { how: 'K1 held to a missing REJECTION_RULES v7', r: historyAs('M', K1, missing), name: 'SettingVersionMissing', message: 'Setting version missing' },
    ];
    for (const { how, r, name, message } of runs) {
      expect.soft(r.error, `${how}: the handler does not throw`).toBeUndefined();
      expect.soft(statusOf(r as any), `${how}: 500 (${describe(r)})`).toBe(500);
      expect.soft(bodyOf(r as any), `${how}: the body is exactly the existing message`).toEqual({ message: 'Failed to retrieve candidate events' });
      const lines = logLines(r).filter((l) => l.includes('get_candidate_events_error'));
      expect.soft(lines.length, `${how}: one get_candidate_events_error log line`).toBe(1);
      let parsed: any = {};
      try { parsed = JSON.parse(lines[0] ?? '{}'); } catch { /* checked below */ }
      expect.soft(parsed.error, `${how}: the log line names the error (${lines[0]})`).toBe(name);
      expect.soft((lines[0] ?? '').includes(message), `${how}: the log line does not carry the error message (${lines[0]})`).toBe(false);
      if (message === FAIL_MESSAGE) expect.soft(logLines(r).filter((l) => l.includes('ZZ-NH385-DENIED')), `${how}: no log line carries the AWS message`).toEqual([]);
      noneOf(String(r.response?.body ?? ''), [...cutValues(A), WHO.R.name], `${how}: the 500 body`);
    }
    const plainT = tables();
    for (const who of ['R', 'P'] as Who[]) {
      for (const [t, fail, label] of [[plainT, denied, 'config read refused'], [missing, undefined, 'K1 held to a missing version']] as [Tables, FailTable | undefined, string][]) {
        const r = historyAs(who, K1, t, {}, fail);
        const body = ok(r, `${who} on K1, ${label}`);
        expect.soft(configCalls(r).length, `${who} on K1, ${label}: no config read`).toBe(0);
        expect.soft(body, `${who} on K1, ${label}: the same answer as in the healthy world`).toEqual(ok(historyAs(who, K1, plainT), `${who} on K1, healthy world`));
      }
    }
  });

  test('AC-8 Nothing in the request widens it: forged query values and company headers give M the same body as M\'s plain call, cut on K1 and kept on K2', async ({}, ti) => {
    once(ti.project.name);
    const t = tables();
    const headers = { 'x-tenant-id': B, 'x-company-id': B, 'tenant-id': B, 'x-role': 'TA', 'x-can-decide': 'true' };
    const k1 = { role: 'TA', ownerId: WHO.R.sub, can_decide: 'true', decider: 'HR_OR_HM', tenantId: B, relation: 'recruiter' };
    const k2 = { role: 'panel', ownerId: WHO.P.sub, can_decide: 'false', decider: 'HR_ONLY', tenantId: B, relation: 'panel' };
    const plain1 = ok(historyAs('M', K1, t), 'M on K1, plain');
    expect.soft(isCutHistory(plain1), 'M on K1, plain: cut').toBe(true);
    expect.soft(ok(historyAs('M', K1, t, { query: k1, headers }), 'M on K1, forged'), 'M on K1, forged values: the same body as the plain call').toEqual(plain1);
    const plain2 = ok(historyAs('M', K2, t), 'M on K2, plain');
    expect.soft(ok(historyAs('M', K2, t, { query: k2, headers }), 'M on K2, forged'), 'M on K2, forged values: the same body as the plain call (kept)').toEqual(plain2);
  });

  test('AC-9 Company walk: B\'s manager on A\'s candidate is 404 with no settings read; on B\'s own candidate the cut follows B\'s settings, never A\'s', async ({}, ti) => {
    once(ti.project.name);
    for (const k of [K1, K2]) {
      const r = historyAs('MB', k, tables());
      expect.soft(statusOf(r as any), `MB on A's ${NAME[k]}: 404 (${describe(r)})`).toBe(404);
      expect.soft(configCalls(r).length, `MB on A's ${NAME[k]}: no config read`).toBe(0);
    }
    // A's JUNIOR is HR_OR_HM, B's is HR_ONLY: MB on KB is cut.
    const bCut = tables({ [A]: { JUNIOR: 'HR_OR_HM', SENIOR: 'HR_OR_HM', MID: 'HR_OR_HM' }, [B]: { JUNIOR: 'HR_ONLY' } });
    const r1 = historyAs('MB', KB, bCut);
    const b1 = ok(r1, 'MB on KB, B JUNIOR HR_ONLY, A JUNIOR HR_OR_HM');
    noneOf(JSON.stringify(b1), cutValues(B), 'MB on KB (cut)');
    expect.soft(b1, 'MB on KB: cut by B\'s own setting (develop\'s answer with the cut applied)').toEqual(cutForNonDecider(dev('history', 'MB', KB)));
    const keys = configCalls(r1).map((c) => JSON.stringify(c.input?.ExpressionAttributeValues ?? c.input?.Key ?? {}));
    expect.soft(keys.length, 'MB on KB: the settings were read').toBeGreaterThan(0);
    expect.soft(keys.filter((x) => !x.includes(`TENANT#${B}`) || x.includes(A)), 'every config read names company B only').toEqual([]);
    // A's JUNIOR is HR_ONLY, B's is HR_OR_HM: MB on KB is kept.
    const bKept = tables({ [A]: { JUNIOR: 'HR_ONLY' }, [B]: { JUNIOR: 'HR_OR_HM' } });
    expect.soft(ok(historyAs('MB', KB, bKept), 'MB on KB, B JUNIOR HR_OR_HM'), 'MB on KB: kept by B\'s own setting (develop\'s answer)').toEqual(dev('history', 'MB', KB));
  });

  test('AC-10 AWS calls: M\'s calls equal develop\'s plus exactly one active-settings Query per setting type (and one GetItem per older held version), minus only the name lookups of people now on no row; R\'s and P\'s equal develop\'s; no model call', async ({}, ti) => {
    once(ti.project.name);
    const types = settingTypes();
    expect(types.length, 'the settings helper reads a list of setting types').toBeGreaterThan(5);
    const active = types.map(() => `dynamodb Query ${TABLE.config} GSI1-active-configs`);
    const t = tables();
    const gone = [WHO.D1.sub, WHO.D2.sub];
    for (const k of [K1, K2]) {
      const r = historyAs('M', k, t);
      ok(r, `M on ${NAME[k]}`);
      // K1 is cut: the names of D1 and D2 are no longer asked for. K2 is kept: develop's lookups stay.
      const want = [...devCalls('history', 'M', k).filter((l) => k === K2 || !gone.some((g) => l.includes(g))), ...active].sort();
      expect.soft(awsCalls(r), `M on ${NAME[k]}: develop's calls + ${types.length} active-settings reads${k === K1 ? ' - the lookups of D1 and D2' : ''}`).toEqual(want);
    }
    // A candidate held to an older version: one GetItem on the config table for it.
    let held = withNewDeciderVersion(t, A, { JUNIOR: 'HR_OR_HM' });
    held = withSaga(held, K1, { settingVersions: { REJECTION_RULES: 1 } });
    const rh = historyAs('M', K1, held);
    ok(rh, 'M on K1 held to REJECTION_RULES v1');
    expect.soft(awsCalls(rh), 'M on K1 held to v1: develop\'s calls + the active reads + one GetItem of v1 - the lookups of D1 and D2').toEqual(
      [...devCalls('history', 'M', K1).filter((l) => !gone.some((g) => l.includes(g))), ...active, `dynamodb GetItem ${TABLE.config}`].sort());
    // Rule 3: the settings are read on every hiring-manager call, even when the history holds nothing to cut (K1 with only its created event
    // and the ordinary move left).
    const bare = structuredClone(t);
    const keepK1 = (r: any) => r['PK']?.['S'] !== `CANDIDATE#${K1}` || r['SK']?.['S'] === 'SAGA' || /^INTERVIEW#/.test(r['SK']?.['S']) || r['eventType']?.['S'] === 'CandidateCreated' || r['from']?.['S'] === 'SCREENING';
    bare[TABLE.state] = bare[TABLE.state]!.filter(keepK1);
    bare[TABLE.events] = bare[TABLE.events]!.filter(keepK1);
    const rb = historyAs('M', K1, bare);
    const bb = ok(rb, 'M on K1 with nothing to cut');
    expect.soft(eventsIn(bb).length, 'K1 with nothing to cut: two rows left').toBe(2);
    expect.soft(configCalls(rb).filter((c) => c.op === 'Query' && c.input?.IndexName === 'GSI1-active-configs').length, 'M on K1 with nothing to cut: the settings are still read, once per type').toBe(types.length);
    for (const who of ['R', 'P'] as Who[]) {
      for (const k of [K1, K2]) {
        const r = historyAs(who, k, t);
        ok(r, `${who} on ${NAME[k]}`);
        expect.soft(awsCalls(r), `${who} on ${NAME[k]}: exactly develop's calls`).toEqual(devCalls('history', who, k));
      }
    }
    for (const who of ['R', 'M', 'P'] as Who[]) {
      const r = historyAs(who, K1, t);
      expect.soft(r.calls.filter((c) => c.service === 'bedrock' || c.service === 'http').map((c) => `${c.service} ${c.op}`), `${who}: no model or outside call`).toEqual([]);
    }
  });

  test('AC-11 IAM and pins: infra/ gains exactly one policy on the getCandidateEvents role with config GetItem on the table and Query on the named GSI1-active-configs index; allow/nh-385.json declares exactly those lines; pins.mjs check passes', async ({}, ti) => {
    once(ti.project.name);
    test.setTimeout(12 * 60_000);
    const pins = join(__dirname, 'support', 'pins', 'pins.mjs');
    const TABLE_ARN = 'arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-config';
    const WANT = [`Allow dynamodb:GetItem ${TABLE_ARN} null`, `Allow dynamodb:Query ${TABLE_ARN}/index/GSI1-active-configs null`].sort();
    const declared = JSON.parse(readFileSync(join(__dirname, 'allow', 'nh-385.json'), 'utf8')) as { card: string; files?: unknown[]; iam?: { role: string; line: string }[]; permission_lines?: string[] };
    expect(declared.card, 'allow/nh-385.json is this card\'s declaration').toBe('nh-385');
    expect.soft(declared.files ?? [], 'it declares no watched-file change (lambda/shared is not edited, D-385.6)').toEqual([]);
    const allows = (declared.iam ?? []).map((d) => d.line).filter((l) => l.startsWith('Allow ') || l.startsWith('Deny '));
    expect.soft(allows.sort(), 'it declares exactly the two config read statements').toEqual(WANT);
    const rest = (declared.iam ?? []).map((d) => d.line).filter((l) => !allows.includes(l));
    expect.soft(rest.filter((l) => /^role\s*=/.test(l)), 'the declared policy is attached to the getCandidateEvents role').toEqual(['role = aws_iam_role.get_candidate_events.id']);
    expect.soft(rest.filter((l) => !/^role\s*=/.test(l) && !/^name\s*=\s*"[^"]+"$/.test(l)), 'nothing else is declared but the policy\'s name').toEqual([]);
    const owners = [...new Set((declared.iam ?? []).map((d) => d.role))];
    expect.soft(owners.length, 'one policy owns them').toBe(1);
    expect.soft(owners[0] ?? '', 'the policy is in infra/').toMatch(/^infra\/aws_iam_role_policy\./);
    const now = JSON.parse(execFileSync('node', [pins, 'iam', '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
    const owner = now.owners?.[owners[0] ?? ''];
    expect.soft((owner?.lines ?? []).slice().sort(), 'the policy in infra/ holds exactly the declared lines (no write, no wildcard, no table Query)').toEqual((declared.iam ?? []).map((d) => d.line).sort());
    // The policy is on the getCandidateEvents role.
    const tf = readFileSync(join(REPO, 'infra', 'talentflow-audit-stream.tf'), 'utf8');
    const res = (owners[0] ?? '').split('.').pop() ?? '';
    const block = new RegExp(`resource\\s+"aws_iam_role_policy"\\s+"${res}"\\s*\\{[\\s\\S]*?\\n\\}`).exec(tf)?.[0] ?? '';
    expect.soft(block.length > 0, `the policy ${res} is in infra/talentflow-audit-stream.tf`).toBe(true);
    // Terraform never manages a table row (LESSONS 16 Nov; standing line 12).
    for (const dir of ['infra', 'talent-flow-infra']) {
      const items = readdirSync(join(REPO, dir)).filter((f) => f.endsWith('.tf')).filter((f) => /resource\s+"aws_dynamodb_table_items?"/.test(readFileSync(join(REPO, dir, f), 'utf8')));
      expect.soft(items, `${dir}: no table item resource`).toEqual([]);
    }
    // Every other IAM line of infra/ and talent-flow-infra/ is as at the start (until this card has landed there).
    const base = baseOf();
    const was = JSON.parse(execFileSync('node', [pins, 'iam', '--root', REPO, '--at', base], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
    const landed = !!was.owners?.[owners[0] ?? ''];
    if (!landed) {
      const lines = (o: any) => Object.entries(o.owners ?? {}).flatMap(([k, v]: [string, any]) => (v.lines ?? []).map((l: string) => `${k} | ${l}`));
      const before = new Set(lines(was));
      const after = new Set(lines(now));
      // Child lock nh-385.2 (NH-394 PR 841): when another card's declaration rides on this branch (it brought this card's build in
      // before this card landed), the lines that card adds are its own to judge. Then only the lines of the getCandidateEvents role
      // (every owner whose name holds get_candidate_events) are judged here. Alone, the whole change is judged as before.
      const mine = (l: string) => ridesAlong(base) ? /^[^|]*get_candidate_events[^|]*\|/.test(l) : true;
      expect.soft([...after].filter((l) => !before.has(l) && mine(l)).sort(), 'the only new IAM lines are the declared ones').toEqual((declared.iam ?? []).map((d) => `${d.role} | ${d.line}`).sort());
      expect.soft([...before].filter((l) => !after.has(l) && mine(l)), 'no IAM line is removed or changed').toEqual([]);
      if (!ridesAlong(base)) {
        const check = spawnSync(process.execPath, [pins, 'check', '--root', REPO], { cwd: REPO, encoding: 'utf8', timeout: 540_000, maxBuffer: 256 * 1024 * 1024 });
        expect.soft(check.status, `pins.mjs check passes (${(check.stdout + check.stderr).slice(-800)})`).toBe(0);
      }
    }
  });

  test('AC-12 Code shape: getCandidateEvents calls RA.canDecide( with decisionDeciderOf( and settingsForRead(, holds no copy of the decider test, and lambda/shared/ has no change', async ({}, ti) => {
    once(ti.project.name);
    const src = readFileSync(join(REPO, 'lambda', 'getCandidateEvents', 'index.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/([^:])\/\/.*$/gm, '$1');
    expect.soft(/RA\.canDecide\(/.test(src), 'it calls RA.canDecide(').toBe(true);
    expect.soft(/decisionDeciderOf\(/.test(src), 'it calls decisionDeciderOf(').toBe(true);
    expect.soft(/settingsForRead\(/.test(src), 'it calls settingsForRead(').toBe(true);
    expect.soft(/HR_OR_HM/.test(src), 'it holds no copy of the decider test (no HR_OR_HM)').toBe(false);
    const base = baseOf();
    // From the start to the files as they are (committed or not; in CI the same as HEAD).
    // Child lock nh-385.2 (NH-394 PR 841): once this card has landed (its declaration is in the start) later cards may change lambda/shared
    // (the pins check guards the watched files). Before that, alone: the whole of lambda/shared is judged as before. With another
    // card's declaration riding on the branch: only the shared files getCandidateEvents loads are judged here.
    const landed = gitHas(base, 'pepla-web/e2e/acceptance/allow/nh-385.json');
    if (!landed) {
      const rides = ridesAlong(base);
      const used = [...new Set([...src.matchAll(/['"]\.\.\/shared\/([^'"]+)['"]/g)].map((m) => `lambda/shared/${m[1]}`))];
      expect.soft(used.length > 0, 'getCandidateEvents loads files from lambda/shared (so there is something to judge)').toBe(true);
      const shared = execFileSync('git', ['diff', '--name-only', base, '--', ...(rides ? used : ['lambda/shared'])], { cwd: REPO, encoding: 'utf8' }).trim();
      expect.soft(shared, rides ? 'the shared files getCandidateEvents loads have no change from the start' : 'lambda/shared/ has no change from the start').toBe('');
    }
  });
});

// ---------------------------------------------------------------- AC-13, pepla-dev after merge

test.describe('NH-385 · pepla-dev', () => {
  test('AC-13 The manager test login reads the history of the candidate it is hiring manager of and gets 200 (that call reads the config table on dev) @pepla-dev', async ({ page }, ti) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers the rules in AC-1 to AC-12.');
    test.skip(ti.project.name !== 'desktop-1280', 'pepla-dev: once, at one width.');
    test.setTimeout(4 * 60_000);
    const email = process.env['E2E_MANAGER_EMAIL'] ?? '';
    const password = process.env['E2E_MANAGER_PASSWORD'] ?? '';
    expect(email && password, 'the manager test login is set (E2E_MANAGER_EMAIL and _PASSWORD, from load-e2e-logins.py)').toBeTruthy();
    const { region, clientId } = devEnv();
    const oldEnv = join(REPO, 'hr-portal', 'src', 'environments', 'environment.ts');
    const tfApi = (/talentFlow\s*:\s*\{[^}]*?apiUrl\s*:\s*['"`]([^'"`]+)['"`]/s.exec(existsSync(oldEnv) ? readFileSync(oldEnv, 'utf8') : '')?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
    expect(tfApi, 'the TalentFlow API address is written for pepla-dev (hr-portal environment.ts, talentFlow.apiUrl)').toMatch(/^https:\/\/[^/]+\.execute-api\./);
    const auth = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
      headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
      data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: email, PASSWORD: password } }),
    });
    expect(auth.status(), 'the manager signs in at Cognito').toBe(200);
    const token = ((await auth.json()) as any).AuthenticationResult.IdToken as string;
    // The seeded candidate the manager login is hiring manager of (scripts/ci/seed-dev.py SEED_CANDIDATES, "MANAGER": Thabo Seed-One).
    const SEEDED = 'CAND-SEEDDEV00000000000000001';
    const r = await page.request.get(`${tfApi}/v1/candidates/${SEEDED}/events`, { headers: { Authorization: `Bearer ${token}` } });
    expect(r.status(), `the manager reads the history of ${SEEDED}: 200 (a missing config grant answers 500): ${(await r.text()).slice(0, 200)}`).toBe(200);
    const body = (await r.json()) as { events?: unknown[] };
    expect(Array.isArray(body.events), 'the answer has an events list').toBe(true);
  });
});

function gitHas(base: string, path: string): boolean {
  try { execFileSync('git', ['cat-file', '-e', `${base}:${path}`], { cwd: REPO, stdio: 'pipe' }); return true; } catch { return false; }
}

/** Child lock nh-385.2: another card's declaration (allow/<card>.json other than this card's) is added or changed from the start to the files as they are. */
function ridesAlong(base: string): boolean {
  const names = execFileSync('git', ['diff', '--name-only', '--diff-filter=AMR', base, '--', 'pepla-web/e2e/acceptance/allow'], { cwd: REPO, encoding: 'utf8' }).split('\n').map((x) => x.trim()).filter(Boolean);
  return names.some((n) => n !== 'pepla-web/e2e/acceptance/allow/nh-385.json');
}

/** The start of this change: the merge-base with develop (CI: the merge checkout's first parent). */
function baseOf(): string {
  const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8' }).trim();
  for (const ref of ['origin/develop', 'develop']) { try { return git('merge-base', 'HEAD', ref); } catch { /* next */ } }
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    try { git('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { git('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? git('rev-parse', 'HEAD')); }
    return git('rev-parse', 'HEAD^1');
  }
  throw new Error('no start found (git merge-base HEAD origin/develop)');
}
