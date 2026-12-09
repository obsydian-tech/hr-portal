import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO } from './support/rec-14/lambda-harness';
import { C } from './support/rec-04/callers';
import type { Caller } from './support/rec-04/world';
import { bodyOf, describe as say, statusOf } from './support/rec-04/world';
import { anyWrite, awsOf, changedRows, logsOf } from './support/rec-04/roles';
import { answerSchema, checker, operation, readDoc, type Doc } from './support/rec-14/schema';
import { list } from './support/rec-15/world';
import { recordRun } from './support/rec-15c/world';
import {
  A, B, FIRST, MISSING, NOT_WAITING_HMA, OF_A, OF_B, P, R, SUB, WAITING_HMA, WAITING_REC_A, failNth, heldHrOnly, heldHrOrHm, isActiveSettingsQuery, isInterviewQuery,
  isVersionRead, nameOf, newerTypes, readsOf, withDecider, withMissing, withoutRejectionRules, world, type Run, type Tables,
} from './support/nh-301/world';

/**
 * NH-301 step A · Server: "waiting for my decision" on the candidate list (red). Jira NH-301 (REC-UI-03 step 5).
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-301.md, step A only (rules A1 to A3, AC-A1 to AC-A6, D-301.10, D-301.11, D-301.14),
 * passed its check in two rounds (specs/NH-301-spec-check.md, NH-301-spec-check-r2.md). Card notes: cards/nh-301.md (T-301.1 up).
 *
 * Lock acceptance-lock/nh-301, with child lock rec-15.4 (rec-15.spec.ts AC-16: the list's query names gain awaiting_decision), one commit.
 *
 * Every test runs the real lambda/getCandidates (the list) and, as the reference, the real lambda/getCandidate (the record), each call a fresh
 * Node process against REC-14's fake AWS over this card's world (support/nh-301/world.ts, NH-298's world plus this card's candidates), at
 * REC-15's fixed clock. They run once, at 1280: nothing here has a screen width. No pepla-dev test (the spec names none for step A).
 *
 * The record is the reference (D-301.14): a candidate is "waiting for my decision" exactly when the record, read by the same person on the
 * same world, is at Interview, says can_decide true, has no next-step blocker and no waiting Not hired. The tests also name the expected rows
 * of this card's world one by one, so a fault that changed the record and the list together is still caught.
 *
 * Planned green before the build: none. Each test has at least one line that today's develop (which ignores the query value) fails.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

const ROUTE = 'GET /v1/candidates';
const WAIT = { awaiting_decision: 'true' } as const;
const FORBIDDEN = { error: 'Forbidden' };
const BAD = { error: 'Bad request', code: 'INVALID_FIELD', field: 'awaiting_decision' };
const FAILED = { error: 'Something went wrong' };
const rowsIn = (r: Run): any[] => (bodyOf(r)?.candidates ?? []) as any[];
const idsIn = (r: Run): string[] => rowsIn(r).map((x) => x?.id);
const sorted = (xs: string[]) => [...xs].sort();
const hmA = C.hmC1;
const hm2A = C.hmOther;
/** A Recruiter of A who also holds the manager role, signed in as hmA. */
const recruiterManager: Caller = { name: 'Recruiter who is also a manager (hmA)', groups: ['hr_staff', 'perm-recruitment', 'manager'], sub: SUB.hmA };
/** A manager who sits on interview panels of A (panelA) but is no candidate's hiring manager. */
const panelManager: Caller = { name: 'A manager on panels only', groups: ['manager'], sub: SUB.panelA };

let docCache: Doc | undefined;
const doc = () => (docCache ??= readDoc());
function fits(label: string, ...runs: Run[]) {
  for (const r of runs) {
    const s = statusOf(r);
    expect.soft(checker(doc()).check(answerSchema(doc(), ROUTE, s), bodyOf(r)).map((p) => `${ROUTE} ${s}: ${p}`), `${label}: the answer passes api/openapi.yaml`).toEqual([]);
  }
}
function ok(r: Run, label: string) {
  expect(r.error, `${label}: the handler did not throw (${r.error?.message})`).toBeUndefined();
  expect(statusOf(r), `${label}: 200 (${say(r)})`).toBe(200);
}

/** What the record says about one candidate for this person: is it waiting for their decision? (D-301.14) */
function recordSaysWaiting(who: Caller, id: string, t: Tables): boolean {
  const r = recordRun(who, id, t);
  expect.soft(statusOf(r), `${who.name}, the record of ${id}: 200 (${say(r)})`).toBe(200);
  const b = bodyOf(r) ?? {};
  return b.stage === 'INTERVIEW' && b.can_decide === true && b.next_step?.blocker === null && b.not_hired_pending === null;
}
/** The ids the record says wait for this person: every Interview row of their unfiltered list, read one by one. */
function referenceSet(who: Caller, t: Tables): string[] {
  const all = list(who, { limit: '100' }, t);
  ok(all, `${who.name}, the plain list`);
  expect(bodyOf(all)?.nextToken, `${who.name}: the plain list fits on one page`).toBeUndefined();
  return sorted(rowsIn(all).filter((x) => x.stage === 'INTERVIEW').map((x) => x.id).filter((id) => recordSaysWaiting(who, id, t)));
}
/** The filtered rows are the unfiltered rows, unchanged (rule A2: a filter only; same row shape), and the counts are the same. */
function sameRows(label: string, filtered: Run, plainRun: Run) {
  const byId = new Map(rowsIn(plainRun).map((x) => [x.id, x]));
  for (const x of rowsIn(filtered)) expect.soft(x, `${label} ${x.id}: the row is exactly the plain list's row`).toEqual(byId.get(x.id));
  expect.soft(bodyOf(filtered)?.counts, `${label}: counts are worked out before the filter (the plain list's counts)`).toEqual(bodyOf(plainRun)?.counts);
}
const text = (r: Run) => JSON.stringify(bodyOf(r) ?? null);

// ================================================================ AC-A1

test.describe('NH-301 step A: GET /v1/candidates?awaiting_decision=true (Lambda tests)', () => {
  test('AC-A1 A hiring manager gets exactly their Interview candidates whose required interviews are done and whose decision decider lets them decide; the record is the reference; rows and counts are the plain list\'s', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(6 * 60_000);
    const t = world();
    const r = list(hmA, WAIT, t);
    ok(r, 'hmA, awaiting_decision=true');
    fits('AC-A1', r);
    for (const id of WAITING_HMA) expect.soft(idsIn(r), `hmA: ${nameOf(id)} waits for their decision`).toContain(id);
    for (const id of NOT_WAITING_HMA) expect.soft(idsIn(r), `hmA: ${nameOf(id)} is not listed`).not.toContain(id);
    for (const x of rowsIn(r)) {
      expect.soft([x.stage, x.hiring_manager_id, x.not_hired_pending], `hmA ${x.id}: at Interview, theirs, no waiting Not hired`).toEqual(['INTERVIEW', SUB.hmA, null]);
    }
    expect.soft(sorted(idsIn(r)), 'hmA: exactly the candidates whose record shows Decide with nothing blocking').toEqual(referenceSet(hmA, t));
    const plainRun = list(hmA, { limit: '100' }, t);
    expect.soft(rowsIn(r).length, 'hmA: the filter takes rows away').toBeLessThan(rowsIn(plainRun).length);
    sameRows('hmA', r, plainRun);
    // Every interview row is read, not only the first page of them: with Query pages of 4 the answer is the same.
    const paged = list(hmA, WAIT, t, { queryPageSize: 4 });
    ok(paged, 'hmA, Query pages of 4');
    expect.soft(sorted(idsIn(paged)), 'Query pages of 4: the same rows (Pagedivs has its two completed interviews on the second page)').toEqual(sorted(idsIn(r)));
    // hm2A: their own two.
    const r2 = list(hm2A, WAIT, t);
    ok(r2, 'hm2A');
    expect.soft(idsIn(r2), 'hm2A: Otherhm waits for them').toContain(P.other);
    expect.soft(idsIn(r2), 'hm2A: Addedbyrec waits for them').toContain(P.added);
    for (const id of WAITING_HMA) expect.soft(idsIn(r2), `hm2A: never hmA's ${nameOf(id)}`).not.toContain(id);
    expect.soft(sorted(idsIn(r2)), 'hm2A: exactly what their records say').toEqual(referenceSet(hm2A, t));
  });

  test('AC-A1 The decision decider decides (REJECTION_RULES, D-301.14): HR_ONLY takes the rows away from the hiring manager only, per level; no REJECTION_RULES row means HR_OR_HM whatever the move decider says', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(6 * 60_000);
    // HR_ONLY for every level: nothing for hmA, the Recruiter still sees them.
    const hrOnly = withDecider(world(), 'HR_ONLY');
    const r = list(hmA, WAIT, hrOnly);
    ok(r, 'HR_ONLY');
    expect.soft(idsIn(r), 'HR_ONLY everywhere: nothing waits for hmA').toEqual([]);
    const rec = list(C.recruiter, WAIT, hrOnly);
    ok(rec, 'HR_ONLY, the Recruiter');
    for (const id of WAITING_HMA) expect.soft(idsIn(rec), `HR_ONLY: the Recruiter still gets ${nameOf(id)}`).toContain(id);
    // HR_ONLY for MID only: hmA keeps the JUNIOR one.
    const midOnly = withDecider(world(), 'HR_ONLY', 'MID');
    const m = list(hmA, WAIT, midOnly);
    ok(m, 'HR_ONLY for MID');
    expect.soft(idsIn(m), 'HR_ONLY for MID: the JUNIOR candidate still waits for hmA').toContain(P.junior);
    for (const id of [P.ready, P.oldName, P.paged, P.heldRej, P.heldTypes]) expect.soft(idsIn(m), `HR_ONLY for MID: ${nameOf(id)} (MID) is not listed`).not.toContain(id);
    expect.soft(sorted(idsIn(m)), 'HR_ONLY for MID: exactly what the records say').toEqual(referenceSet(hmA, midOnly));
    // No REJECTION_RULES row at all: the decision decider falls back to HR_OR_HM (the move decider to HR_ONLY): listed, though the record offers no Move.
    const none = withoutRejectionRules();
    const n = list(hmA, WAIT, none);
    ok(n, 'no REJECTION_RULES');
    for (const id of WAITING_HMA) expect.soft(idsIn(n), `no REJECTION_RULES: ${nameOf(id)} still waits for hmA`).toContain(id);
    const rec2 = recordRun(hmA, P.ready, none);
    expect.soft([statusOf(rec2), bodyOf(rec2)?.can_decide, bodyOf(rec2)?.can_move], 'no REJECTION_RULES: the record says Decide but not Move (the move decider is not part of the filter)').toEqual([200, true, false]);
    expect.soft(sorted(idsIn(n)), 'no REJECTION_RULES: exactly what the records say').toEqual(referenceSet(hmA, none));
  });

  test('AC-A1 A row is judged by the settings it is held to (settingVersions): its REJECTION_RULES and its INTERVIEW_TYPES, not the active ones', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(6 * 60_000);
    // v1 says HR_ONLY for MID, the active v2 says HR_OR_HM: Heldrules (held to v1) is not listed, Ready (not held) is.
    const a = heldHrOnly();
    const r1 = list(hmA, WAIT, a);
    ok(r1, 'held to an HR_ONLY v1');
    expect.soft(idsIn(r1), 'held to v1 (HR_ONLY for MID): Heldrules is not listed').not.toContain(P.heldRej);
    expect.soft(idsIn(r1), 'active v2 (HR_OR_HM): Ready is listed').toContain(P.ready);
    expect.soft(recordSaysWaiting(hmA, P.heldRej, a), 'the record of Heldrules agrees: no Decide').toBe(false);
    // v1 says HR_OR_HM, the active v2 says HR_ONLY for MID: the other way round.
    const b = heldHrOrHm();
    const r2 = list(hmA, WAIT, b);
    ok(r2, 'held to an HR_OR_HM v1');
    expect.soft(idsIn(r2), 'held to v1 (HR_OR_HM): Heldrules is listed').toContain(P.heldRej);
    expect.soft(idsIn(r2), 'active v2 (HR_ONLY for MID): Ready is not listed').not.toContain(P.ready);
    expect.soft(recordSaysWaiting(hmA, P.heldRej, b), 'the record of Heldrules agrees: Decide').toBe(true);
    // INTERVIEW_TYPES v2 (MID needs all three) is active: Heldtypes (held to v1, both done) still waits, Ready (needs BEHAVIORAL now) does not.
    const c = newerTypes();
    const r3 = list(hmA, WAIT, c);
    ok(r3, 'newer interview types');
    expect.soft(idsIn(r3), 'held to INTERVIEW_TYPES v1: Heldtypes is listed').toContain(P.heldTypes);
    expect.soft(idsIn(r3), 'INTERVIEW_TYPES v2 needs BEHAVIORAL: Ready is not listed').not.toContain(P.ready);
    expect.soft(sorted(idsIn(r3)), 'newer interview types: exactly what the records say').toEqual(referenceSet(hmA, c));
  });

  // ================================================================ AC-A2

  test('AC-A2 Company walk: another manager\'s candidate and company B\'s candidate are never listed; B\'s manager gets only theirs; neither answer holds the other company\'s id, name or count; a request naming the other company changes nothing', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(6 * 60_000);
    const t = world();
    // Company B's hiring manager.
    const b = list(C.managerB, WAIT, t);
    ok(b, 'managerB');
    fits('AC-A2 B', b);
    expect.soft(sorted(idsIn(b)), 'managerB: only Bready (their own ready candidate)').toEqual([P.bReady]);
    const plainB = list(C.managerB, { limit: '100' }, t);
    sameRows('managerB', b, plainB);
    const aRec = list(C.recruiter, { limit: '100' }, t);
    const aIds = [...rowsIn(aRec).map((x) => x.id), ...OF_A, P.strayB];
    const aNames = [...rowsIn(aRec).map((x) => x.name), ...OF_A.map(nameOf), nameOf(P.strayB)];
    expect(aIds.length, 'company A has rows to look for').toBeGreaterThan(20);
    for (const s of aIds) expect.soft(text(b).includes(s), `managerB's answer holds no company A id (${s})`).toBe(false);
    for (const s of aNames) expect.soft(text(b).includes(s), `managerB's answer holds no company A name (${s})`).toBe(false);
    // A request naming company A (query, header, path) changes nothing.
    for (const [what, o] of [['query', { q: { tenantId: A, tenant_id: A } }], ['header', { headers: { 'x-tenant-id': A, 'x-tenant': A } }], ['path', { path: { tenantId: A, tenant_id: A } }]] as const) {
      const r = list(C.managerB, { ...WAIT, ...((o as any).q ?? {}) }, t, { headers: (o as any).headers, path: (o as any).path });
      expect.soft([statusOf(r), sorted(idsIn(r))], `managerB, ${what} naming company A: still only Bready`).toEqual([200, [P.bReady]]);
    }
    // Company A's hiring manager never sees B's row that names them, nor A's stray row stamped B.
    const a = list(hmA, WAIT, t);
    ok(a, 'hmA');
    for (const id of [...OF_B, P.strayB]) expect.soft(idsIn(a), `hmA never gets ${nameOf(id)}`).not.toContain(id);
    for (const id of OF_B) expect.soft(text(a).includes(id) || text(a).includes(nameOf(id)), `hmA's answer holds nothing of company B's ${nameOf(id)}`).toBe(false);
    const hmB = list(C.managerB, WAIT, t);
    expect.soft(idsIn(hmB), 'managerB never gets A\'s row that names them').not.toContain(P.aNamesHmB);
    // B's Recruiter: B's two ready candidates, nothing of A.
    const rb = list(C.recruiterB, WAIT, t);
    ok(rb, 'recruiterB');
    expect.soft(sorted(idsIn(rb)), 'recruiterB: Bready and Bnamesamanager only').toEqual(sorted([P.bReady, P.bNamesHmA]));
    expect.soft(sorted(idsIn(rb)), 'recruiterB: exactly what their records say').toEqual(referenceSet(C.recruiterB, t));
    for (const s of aIds) expect.soft(text(rb).includes(s), `recruiterB's answer holds no company A id (${s})`).toBe(false);
    sameRows('recruiterB', rb, list(C.recruiterB, { limit: '100' }, t));
    // The reads stay inside the caller's company and the caller's own rows.
    const bRows = new Set(rowsIn(plainB).map((x) => x.id));
    for (const x of readsOf(b).filter(isInterviewQuery)) expect.soft(bRows.has(String(x.keyPk).replace(/^CANDIDATE#/, '')), `managerB reads interviews only of their own candidates (${x.keyPk})`).toBe(true);
    for (const x of readsOf(b).filter(isVersionRead)) expect.soft(x.pk, 'managerB reads settings versions of company B only').toBe(`TENANT#${B}`);
    const aOwn = new Set(rowsIn(list(hmA, { limit: '100' }, t)).filter((x) => x.stage === 'INTERVIEW').map((x) => x.id));
    for (const x of readsOf(a).filter(isInterviewQuery)) expect.soft(aOwn.has(String(x.keyPk).replace(/^CANDIDATE#/, '')), `hmA reads interviews only of their own Interview candidates (${x.keyPk})`).toBe(true);
    for (const x of readsOf(a).filter(isVersionRead)) expect.soft(x.pk, 'hmA reads settings versions of company A only').toBe(`TENANT#${A}`);
  });

  // ================================================================ AC-A3

  test('AC-A3 A Recruiter gets every ready Interview candidate of their company whoever hires for it (and a Recruiter who is also a manager the same); a manager on panels only gets none; an Employee, a guest and a caller with no group get 403 before any AWS call', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(8 * 60_000);
    const t = world();
    const r = list(C.recruiter, WAIT, t);
    ok(r, 'the Recruiter');
    fits('AC-A3', r);
    for (const id of WAITING_REC_A) expect.soft(idsIn(r), `the Recruiter: ${nameOf(id)} waits`).toContain(id);
    for (const id of [P.short, P.foreign, P.pendHr, P.pendHm, P.offer, P.hired, P.notHired, P.screening, P.strayB, ...OF_B]) expect.soft(idsIn(r), `the Recruiter: ${nameOf(id)} is not listed`).not.toContain(id);
    const ref = referenceSet(C.recruiter, t);
    expect.soft(sorted(idsIn(r)), 'the Recruiter: exactly the candidates whose record shows Decide with nothing blocking').toEqual(ref);
    sameRows('the Recruiter', r, list(C.recruiter, { limit: '100' }, t));
    const rm = list(recruiterManager, WAIT, t);
    ok(rm, 'a Recruiter who is also a manager');
    expect.soft(sorted(idsIn(rm)), 'a Recruiter who is also a manager: the Recruiter\'s answer').toEqual(sorted(idsIn(r)));
    const pm = list(panelManager, WAIT, t);
    ok(pm, 'a manager on panels only');
    expect.soft(idsIn(pm), 'a manager on panels only: no candidate (they hire for none)').toEqual([]);
    for (const who of [C.employee, C.guest, C.noGroups, C.panelA, C.adminOnly, C.hrNoTick]) {
      for (const q of [WAIT, { ...WAIT, mine: 'true' }, { awaiting_decision: 'yes' }]) {
        const x = list(who, q, t);
        expect.soft([statusOf(x), bodyOf(x), awsOf(x).length], `${who.name} (${JSON.stringify(q)}): 403 before any AWS call`).toEqual([403, FORBIDDEN, 0]);
      }
    }
  });

  // ================================================================ AC-A4

  test('AC-A4 Any value but "true" is 400 INVALID_FIELD awaiting_decision; the filter works with stage, mine, search, role_id and sla_status, before paging, and pages through to the end', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(8 * 60_000);
    const t = world();
    for (const who of [C.recruiter, hmA]) {
      for (const v of ['yes', '1', '', 'false', 'TRUE', 'True', ' true', 'true ', 'true,true']) {
        const x = list(who, { awaiting_decision: v }, t);
        expect.soft([statusOf(x), bodyOf(x)], `${who.name}, awaiting_decision=${JSON.stringify(v)}: 400 INVALID_FIELD`).toEqual([400, BAD]);
        fits(`AC-A4 ${JSON.stringify(v)}`, x);
      }
    }
    // With the other filters: the answer is exactly both filters' rows, the counts are the plain counts.
    const both = list(C.recruiter, WAIT, t);
    const QUERIES: Record<string, string>[] = [
      { stage: 'INTERVIEW' }, { stage: 'OFFER' }, { stage: 'NOT_HIRED' }, { stage: 'APPLIED' }, { mine: 'true' }, { search: FIRST }, { search: 'Ready' },
      { role_id: R.fleet }, { role_id: R.warehouse }, { sla_status: 'ON_TRACK' }, { sla_status: 'OVERDUE' },
    ];
    for (const [who, all] of [[C.recruiter, both], [hmA, list(hmA, WAIT, t)]] as const) {
      const want = new Set(idsIn(all));
      for (const q of QUERIES) {
        const plainRun = list(who, { ...q, limit: '100' }, t);
        const x = list(who, { ...q, ...WAIT, limit: '100' }, t);
        expect.soft(statusOf(x), `${who.name} ${JSON.stringify(q)} + awaiting_decision: 200`).toBe(200);
        expect.soft(sorted(idsIn(x)), `${who.name} ${JSON.stringify(q)} + awaiting_decision: exactly the rows both keep`).toEqual(sorted(idsIn(plainRun).filter((id) => want.has(id))));
        expect.soft(bodyOf(x)?.counts, `${who.name} ${JSON.stringify(q)} + awaiting_decision: the plain counts`).toEqual(bodyOf(plainRun)?.counts);
      }
    }
    expect.soft(idsIn(list(C.recruiter, { ...WAIT, mine: 'true' }, t)), 'the Recruiter, mine: Addedbyrec (they added it) waits').toContain(P.added);
    expect.soft(sorted(idsIn(list(C.recruiter, { ...WAIT, search: 'Ready' }, t))), 'search "Ready": Ready only of this card\'s rows').toContain(P.ready);
    // Paging: the filter runs before the page is cut, so every page but the last is full and the pages add up to the whole answer in order.
    for (const [who, all] of [[C.recruiter, both], [hmA, list(hmA, WAIT, t)]] as const) {
      const order = idsIn(all);
      expect(order.length, `${who.name}: more than three rows wait`).toBeGreaterThan(3);
      const plainOrder = idsIn(list(who, { limit: '100' }, t));
      expect(plainOrder.slice(0, 3).every((id) => order.includes(id)), `${who.name}: the plain list's first three rows are not all waiting (so a filter after paging shows)`).toBe(false);
      for (const limit of [1, 2, 3]) {
        const seen: string[] = [];
        let token: string | undefined;
        for (let i = 0; i < 40; i++) {
          const page = list(who, { ...WAIT, limit: String(limit), ...(token ? { nextToken: token } : {}) }, t);
          expect.soft(statusOf(page), `${who.name}, pages of ${limit}, page ${i + 1}: 200 (${say(page)})`).toBe(200);
          const ids = idsIn(page);
          token = bodyOf(page)?.nextToken;
          if (token) expect.soft(ids.length, `${who.name}, pages of ${limit}, page ${i + 1}: a page with a next one is full`).toBe(limit);
          seen.push(...ids);
          if (!token || statusOf(page) !== 200) break;
        }
        expect.soft(token, `${who.name}, pages of ${limit}: the last page has no nextToken`).toBeUndefined();
        expect.soft(seen, `${who.name}, pages of ${limit}: the pages add up to the whole answer, in order`).toEqual(order);
      }
    }
  });

  test('AC-A4 Rule A3: api/openapi.yaml lists awaiting_decision on GET /v1/candidates (query, not required, only "true"); the app\'s types follow', async ({}, testInfo) => {
    once(testInfo.project.name);
    const op = operation(doc(), ROUTE);
    const params = ((op?.parameters ?? []) as any[]).filter((p) => p.in === 'query');
    const p = params.find((x) => x.name === 'awaiting_decision');
    expect(p, 'awaiting_decision is a query value of GET /v1/candidates').toBeTruthy();
    expect.soft(!!p?.required, 'it is not required').toBe(false);
    expect.soft([p?.schema?.type, p?.schema?.enum], 'its only value is "true"').toEqual(['string', ['true']]);
    expect.soft(!!answerSchema(doc(), ROUTE, 400), 'the 400 is described').toBe(true);
    const types = readFileSync(join(REPO, 'pepla-web/src/app/core/api/openapi.d.ts'), 'utf8');
    const at = types.indexOf('awaiting_decision?: "true"');
    expect(at, 'the app\'s types (openapi.d.ts, regenerated) carry awaiting_decision?: "true"').toBeGreaterThan(-1);
    const block = types.slice(types.lastIndexOf('query?: {', at), at);
    expect.soft(/mine\?: "true"/.test(block) && /role_id\?: string/.test(block), 'it sits in the same query block as mine and role_id (GET /v1/candidates)').toBe(true);
  });

  // ================================================================ AC-A5

  test('AC-A5 A missing setting version leaves only that row out (200); a failed interview read or settings read is a 500 with no row data in the answer or the log, never a row quietly left out', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(6 * 60_000);
    const t = withMissing();
    for (const who of [hmA, C.recruiter]) {
      const r = list(who, WAIT, t);
      ok(r, `${who.name}, with two rows held to missing versions`);
      fits('AC-A5 missing', r);
      for (const id of Object.keys(MISSING)) expect.soft(idsIn(r), `${who.name}: ${nameOf(id)} (its version is not there) is left out`).not.toContain(id);
      for (const id of WAITING_HMA) expect.soft(idsIn(r), `${who.name}: ${nameOf(id)} is still listed`).toContain(id);
    }
    const NEVER_IN_LOG = [FIRST, 'CAND-', 'SECRET-DETAIL', 'nh298 planted'];
    const failsRight = (label: string, x: Run) => {
      expect.soft(x.error, `${label}: the handler did not throw`).toBeUndefined();
      expect.soft([statusOf(x), bodyOf(x)], `${label}: 500 with no list`).toEqual([500, FAILED]);
      for (const s of NEVER_IN_LOG) {
        expect.soft(text(x).includes(s), `${label}: the answer holds no "${s}"`).toBe(false);
        expect.soft(logsOf(x).some((l) => l.includes(s)), `${label}: no log line holds "${s}"`).toBe(false);
      }
    };
    // The interview read of a waiting candidate that is NOT on the first page (limit 1): the filter needs it, so it must fail the request.
    const plainWorld = world();
    const q = { ...WAIT, limit: '1' };
    const clean = list(hmA, q, plainWorld);
    ok(clean, 'hmA, one row a page');
    const onPage = idsIn(clean)[0];
    const target = WAITING_HMA.find((id) => id !== onPage)!;
    const fault = failNth(clean, 'Query', (x) => isInterviewQuery(x) && x.keyPk === `CANDIDATE#${target}`);
    expect(fault, `the filter reads ${nameOf(target)}'s interviews though it is not on the page`).toBeDefined();
    failsRight(`a failed interview read of ${nameOf(target)}`, list(hmA, q, plainWorld, { fail: fault! }));
    // The active settings read.
    const cleanR = list(C.recruiter, WAIT, plainWorld);
    const sFault = failNth(cleanR, 'Query', isActiveSettingsQuery);
    expect(sFault, 'the list reads the active settings').toBeDefined();
    failsRight('a failed settings read', list(C.recruiter, WAIT, plainWorld, { fail: sFault! }));
    // A settings version read that fails (not missing: the read itself failed) for a held row: a 500, not "left out".
    const held = heldHrOrHm();
    const cleanH = list(hmA, q, held);
    ok(cleanH, 'hmA, held world, one row a page');
    const vFault = failNth(cleanH, 'GetItem', (x) => isVersionRead(x) && x.sk === 'CONFIG#REJECTION_RULES#v1');
    expect(vFault, 'the filter reads Heldrules\' REJECTION_RULES v1').toBeDefined();
    failsRight('a failed settings version read', list(hmA, q, held, { fail: vFault! }));
  });

  // ================================================================ AC-A6

  test('AC-A6 No new kind of AWS call and no write: the filtered read uses only the calls the plain list already makes (so no new grant), never a Scan, and changes no row', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(6 * 60_000);
    const kind = (c: any) => [c.service, c.op, String(c.table ?? c.input?.TableName ?? ''), String(c.input?.IndexName ?? '')].join(' ');
    for (const [label, who, t] of [
      ['hmA', hmA, world()], ['the Recruiter', C.recruiter, world()], ['managerB', C.managerB, world()], ['hmA, held settings', hmA, heldHrOrHm()], ['the Recruiter, held settings', C.recruiter, heldHrOnly()],
    ] as const) {
      const before = structuredClone(t);
      const r = list(who, WAIT, t);
      ok(r, label);
      expect.soft(anyWrite(r).map(kind), `${label}: no write`).toEqual([]);
      expect.soft(changedRows(before, r.tables), `${label}: no row changed`).toEqual([]);
      expect.soft(awsOf(r).filter((c: any) => /Scan/.test(c.op)).map(kind), `${label}: no Scan`).toEqual([]);
      // The same caller's plain list (every row on one page, so every Interview and Offer row gets its page reads) makes every kind of call
      // the role is used to.
      const plainRun = list(who, { limit: '100' }, t);
      expect(bodyOf(plainRun)?.nextToken, `${label}: the plain list fits on one page`).toBeUndefined();
      const known = new Set(awsOf(plainRun).map(kind));
      const fresh = [...new Set(awsOf(r).map(kind))].filter((k) => !known.has(k));
      expect.soft(fresh, `${label}: no kind of AWS call the plain list does not already make`).toEqual([]);
      expect.soft(idsIn(r).length, `${label}: the filter is in use (this answer is not the plain list)`).toBeLessThan(rowsIn(plainRun).length);
    }
  });
});
