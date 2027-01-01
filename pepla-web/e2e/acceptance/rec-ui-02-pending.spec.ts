import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { ON_DEV, type SignInPage } from './support/fixtures';
import type { CognitoFake } from './support/cognito-fake';
import type { ModulesFake } from './support/mod-02/modules-fake';
import { WHO, enter, quiet, type Cand, type HireFake, type Who } from './support/rec-ui/harness';
import { RW, main, norm, openRecord, pageButton, personHeader, readHeader, type RecordFake } from './support/rec-ui-02/record';
import { openSeededCandidate } from './support/rec-ui-02/open-seeded';
import { ANY_MUST, PW, anyNotHired, drawsClock, expect, headerLozenge, must, onScreenProblems, test, waitOn } from './support/rec-ui-02/pending';
import { answerSchema, checker, readDoc, type Doc } from './support/rec-14/schema';
import { C } from './support/rec-04/callers';
import { bodyOf, describe, statusOf, type Caller } from './support/rec-04/world';
import { awsOf, changedRows } from './support/rec-04/roles';
import { list } from './support/rec-15/world';
import { Q, SUB, recordRun, withCandidate, world, type Run, type Tables } from './support/rec-15c/world';
import { card, showStage } from './support/ang-01/gallery';
import { withoutRec08ViewRows } from './support/rec-08/grants'; // child lock rec-08.1

/**
 * REC-UI-02 step 6 · A waiting Not hired shows on the record: when a Not hired is recorded but waits for someone else to confirm, the
 * candidate record says so, the same way the board card does. Jira NH-280 (F-17, epic NH-223, amber). Lock acceptance-lock/rec-ui-02.7,
 * one squashed commit on top of the child lock acceptance-lock/rec-15c.3 (which adds the key to rec-15c's exact key lists), on develop
 * c88abee. Spec: onboarding-cards/specs/REC-UI-02-later-steps.md section 3 (rules 1 to 5, AC-P1 to AC-P8), its checks -spec-check-r1.md
 * (F-4, F-5, S-1, S-2, S-4) and -r2.md (G-1, G-2); decision D-RUI-02.32. Where the spec is silent, cards/rec-ui-02.7.md says what these
 * tests take (T-P1 to T-P8).
 *
 * Two halves. The answer tests (AC-P1, AC-P2, the server half of AC-P7) run the real lambda/getCandidate and lambda/getCandidates in a
 * fresh Node process against REC-14's fake AWS over REC-15 step C's world (support/rec-15c/world.ts), once, at 1280. The screen tests run
 * the app against the record fake with the waiting decision added (support/rec-ui-02/pending.ts), at 1280 and 390 unless they say why not.
 * No locked line moves: AC-R5 of rec-ui-02-record.spec.ts stays as it is and the waiting case lives here (T-P1).
 *
 * Words: only Iggie's approved board lines (DECISIONS 24 Nov 2026 10:43 SAST): "An HR person must confirm before this is final." and
 * "{name} must confirm before this is final.". Page time is 19 Nov 2026 10:00 in Johannesburg (the harness clock). AC-P8 runs on pepla-dev
 * only. No test calls Bedrock or any paid AI.
 */

const phone = () => test.info().project.name === 'phone-390';
const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
const once = () => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(test.info().project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

// ================================================================ the answer (AC-P1, AC-P2, AC-P7 server half)
const ROUTE = 'GET /v1/candidates/{id}';
let docCache: Doc | undefined;
const doc = () => (docCache ??= readDoc());
const R_ = C.recruiter;
const HM = C.hmC1; // hmA, the hiring manager of every Fleet controller candidate of the world
const P = C.panelA; // a panel member of full, ready, twice, foreign, offer, legacy, employed, notHired and old
const B = C.recruiterB;

/** A stored waiting decision with values that must never travel: who recorded it, the reason, when, a note holding an ID and a phone number. */
const NH_NOTE = 'zz-recui027-note Thabo said 8001015009087 and +27 82 555 7788';
const NH_BY = 'zz-recui027-recorder-sub';
const NH_AT = '2026-11-21T06:44:12.004Z';
const NH_REASON = 'SALARY_MISMATCH';
const decision = (awaiting: unknown, extra: Record<string, unknown> = {}) => ({ by: NH_BY, reason_code: NH_REASON, at: NH_AT, ...(awaiting === undefined ? {} : { awaiting }), note: NH_NOTE, ...extra });
const HM_WAIT = (personId: string) => ({ awaiting: { kind: 'HIRING_MANAGER', personId } });
const HR_WAIT = { awaiting: { kind: 'HR' } };

const read = (who: Caller, id: string, t: Tables): Run => recordRun(who, id, t);
const okBody = (r: Run, label: string) => {
  expect(statusOf(r), `${label}: 200 (${describe(r).slice(0, 300)})`).toBe(200);
  return bodyOf(r) as Record<string, any>;
};
/** The answer passes api/openapi.yaml (the record's 200 or 404). */
const misfit = (r: Run): string[] => {
  const s = statusOf(r);
  if (s === undefined) return [`no answer (${describe(r)})`];
  return checker(doc()).check(answerSchema(doc(), ROUTE, s), bodyOf(r)).map((p) => `${ROUTE} ${s}: ${p}`);
};
/** The field holds who it waits on and nothing else; no value of the stored decision is anywhere in the answer. */
function onlyWho(label: string, a: Record<string, any> | undefined) {
  const f = a?.['not_hired_pending'];
  if (f && typeof f === 'object') {
    expect.soft(Object.keys(f), `${label}: not_hired_pending holds awaiting only`).toEqual(['awaiting']);
    expect.soft(Object.keys(f.awaiting ?? {}).every((k) => ['kind', 'personId'].includes(k)), `${label}: awaiting holds kind and personId only (${JSON.stringify(f.awaiting)})`).toBe(true);
  }
  const text = JSON.stringify(a ?? null);
  for (const v of [NH_NOTE, 'zz-recui027', '8001015009087', '555 7788', NH_BY, NH_AT, NH_REASON]) expect.soft(text.includes(v), `${label}: "${v}" is not in the answer`).toBe(false);
  expect.soft(/"(recorded_by|note)"\s*:/.test(text), `${label}: no recorded_by or note key anywhere`).toBe(false);
}
/** Every AWS call of a run, in order (a waiting decision adds no read). */
const callsOf = (r: Run) => awsOf(r).map((c: any) => `${c.service} ${c.op} ${c.table ?? ''} ${c.input?.IndexName ?? ''} ${JSON.stringify(c.input?.Key ?? {})}`);
/** The list row of a candidate, open or Not hired, for this caller. */
function listRow(who: Caller, id: string, t: Tables): Record<string, any> | undefined {
  for (const q of [{}, { stage: 'NOT_HIRED' }] as Array<Record<string, string>>) {
    const row = ((bodyOf(list(who, q, t))?.candidates ?? []) as any[]).find((x) => x.id === id);
    if (row) return row;
  }
  return undefined;
}

test.describe('AC-P1 Answer', () => {
  test('AC-P1 The Recruiter and the candidate\'s hiring manager get not_hired_pending always: null when nothing waits, { awaiting: { kind: HR } } or { awaiting: { kind: HIRING_MANAGER, personId } } as stored; a panel member\'s answer never has the key; nothing else of the decision travels', async () => {
    once();
    // ready waits for hm2A (not ready's own manager hmA, so a record that sends the row's or the role's manager is caught); applied
    // waits for any HR person; screening has nothing waiting; offer (a panel member's candidate) waits for HR too.
    let t = withCandidate(world(), Q.ready, { not_hired_pending: decision({ kind: 'HIRING_MANAGER', personId: SUB.hm2A }) });
    t = withCandidate(t, Q.applied, { not_hired_pending: decision({ kind: 'HR' }) });
    t = withCandidate(t, Q.offer, { not_hired_pending: decision({ kind: 'HR' }) });
    for (const [kind, who] of [['R', R_], ['HM', HM]] as const) {
      const cases: Array<[string, string, unknown]> = [['ready', Q.ready, HM_WAIT(SUB.hm2A)], ['applied', Q.applied, HR_WAIT], ['offer', Q.offer, HR_WAIT], ['screening', Q.screening, null]];
      for (const [label, id, want] of cases) {
        const r = read(who, id, t);
        const a = okBody(r, `${kind} opens ${label}`);
        expect.soft('not_hired_pending' in a, `${kind} ${label}: the key is present`).toBe(true);
        expect.soft(a['not_hired_pending'], `${kind} ${label}: exactly ${JSON.stringify(want)}`).toEqual(want);
        onlyWho(`${kind} ${label}`, a);
        expect.soft(misfit(r), `${kind} ${label}: the answer passes api/openapi.yaml`).toEqual([]);
      }
    }
    // A panel member opens two candidates that wait and one that does not: never the key.
    for (const [label, id] of [['ready (waits for hm2A)', Q.ready], ['offer (waits for HR)', Q.offer], ['full', Q.full]] as const) {
      const r = read(P, id, t);
      const a = okBody(r, `P opens ${label}`);
      expect.soft('not_hired_pending' in a, `P ${label}: no not_hired_pending key`).toBe(false);
      expect.soft(JSON.stringify(a).includes(SUB.hm2A), `P ${label}: the person it waits on is not in the answer`).toBe(false);
      onlyWho(`P ${label}`, a);
      expect.soft(misfit(r), `P ${label}: the answer passes api/openapi.yaml`).toEqual([]);
    }
    // Company B reads its own waiting candidate with its own field, and nothing of A.
    const tb = withCandidate(t, Q.bCand, { not_hired_pending: decision({ kind: 'HR' }, { note: 'zz-recui027-b-note' }) });
    const b = okBody(read(B, Q.bCand, tb), 'B opens its own bCand');
    expect.soft(b['not_hired_pending'], 'B: its own decision, kind HR').toEqual(HR_WAIT);
    expect.soft(JSON.stringify(b).includes('zz-recui027-b-note'), 'B: not its note').toBe(false);
  });

  test('AC-P1 The record reads the waiting decision from the row it already reads: the same AWS calls with and without one, and nothing is written', async () => {
    once();
    const plainWorld = world();
    const t = withCandidate(plainWorld, Q.ready, { not_hired_pending: decision({ kind: 'HIRING_MANAGER', personId: SUB.hm2A }) });
    for (const [kind, who] of [['R', R_], ['HM', HM], ['P', P]] as const) {
      const waiting = read(who, Q.ready, t);
      expect.soft(statusOf(waiting), `${kind}: 200`).toBe(200);
      expect.soft(callsOf(waiting), `${kind}: the same AWS calls as without a waiting decision (no read of the role, the person or the decision)`).toEqual(callsOf(read(who, Q.ready, plainWorld)));
      expect.soft(withoutRec08ViewRows(changedRows(t, waiting.tables)), `${kind}: the read changes no row (the stored decision stays as it is)`).toEqual([]); // child lock rec-08.1: REC-08's new view row left out (rec-08.spec.ts AC-7)
    }
  });

  test('AC-P1 api/openapi.yaml: CandidateRecord.not_hired_pending is the same schema as CandidateRow.not_hired_pending (inline, nullable, closed, awaiting with kind HIRING_MANAGER or HR and an optional personId) and is not required; the checker fails a copied decision', async () => {
    once();
    const d = doc();
    const rec = d.components?.schemas?.['CandidateRecord'];
    const row = d.components?.schemas?.['CandidateRow'];
    const f = rec?.properties?.['not_hired_pending'];
    expect(f, 'CandidateRecord has not_hired_pending').toBeTruthy();
    const bare = (s: any) => JSON.parse(JSON.stringify(s ?? null, (k, v) => (k === 'description' ? undefined : v)));
    expect.soft(bare(f), 'the same schema as CandidateRow.not_hired_pending (descriptions aside): one shape, written once').toEqual(bare(row?.properties?.['not_hired_pending']));
    expect.soft((rec?.required ?? []).includes('not_hired_pending'), 'not required (a panel member\'s answer has no such key, G-2)').toBe(false);
    const ck = checker(d);
    const ok200 = answerSchema(d, ROUTE, 200);
    const base = { id: 'c', candidateId: 'c', stage: 'INTERVIEW', role_id: 'r', role_title: 'T', level: 'MID', applied_at: NH_AT, can_move: true, can_decide: true };
    for (const p of [null, HR_WAIT, HM_WAIT('sub-x')]) expect.soft(ck.check(ok200, { ...base, not_hired_pending: p }), `${JSON.stringify(p)} passes`).toEqual([]);
    expect.soft(ck.check(ok200, base), 'an answer without the key passes (a panel member\'s)').toEqual([]);
    const bad: Array<[string, unknown]> = [
      ['the whole stored decision', decision({ kind: 'HR' })], ['a note next to awaiting', { ...HR_WAIT, note: 'x' }], ['by inside awaiting', { awaiting: { kind: 'HR', by: 'x' } }],
      ['a name inside awaiting', { awaiting: { kind: 'HIRING_MANAGER', personId: 'p', name: 'Sipho' } }], ['an unknown kind', { awaiting: { kind: 'PANEL' } }], ['no awaiting', {}], ['true', true],
    ];
    for (const [label, p] of bad) expect.soft(ck.check(ok200, { ...base, not_hired_pending: p }).length > 0, `${label} fails`).toBe(true);
  });
});

test.describe('AC-P2 Same as the list', () => {
  test('AC-P2 For the same stored row the record\'s not_hired_pending equals the list row\'s, for the Recruiter and the hiring manager: nothing waits, HR, a hiring manager, and every stored shape the list reads as HR (one mapping, not two)', async () => {
    once();
    test.setTimeout(6 * 60_000);
    // Three plain cases, then the stored shapes REC-UI-01.6 rule 1 reads as kind HR (rec-15.spec.ts AC-14, child lock rec-15.1), each on its own candidate.
    const cases: Array<[string, string, unknown]> = [
      ['nothing waits', Q.screening, undefined],
      ['waits for any HR person', Q.applied, decision({ kind: 'HR' })],
      ['waits for a hiring manager', Q.ready, decision({ kind: 'HIRING_MANAGER', personId: SUB.hm2A })],
      ['awaiting missing', Q.twice, decision(undefined)],
      ['awaiting is an empty map', Q.foreign, decision({})],
      ['an unknown kind', Q.offer, decision({ kind: 'PANEL', personId: SUB.hmA })],
      ['HIRING_MANAGER with no personId', Q.junior, decision({ kind: 'HIRING_MANAGER' })],
      ['HIRING_MANAGER with an empty personId', Q.bDept, decision({ kind: 'HIRING_MANAGER', personId: '' })],
      ['HIRING_MANAGER with a number for personId', Q.old, decision({ kind: 'HIRING_MANAGER', personId: 42 })],
      ['HR that also names a person', Q.legacy, decision({ kind: 'HR', personId: SUB.hm2A })],
      ['HIRING_MANAGER with a name and an email stored next to it', Q.employed, decision({ kind: 'HIRING_MANAGER', personId: SUB.hmA, name: 'zz-stored-name Sipho', email: 'zz-stored@example.test' })],
      ['a lower-case kind', Q.full, decision({ kind: 'hiring_manager', personId: SUB.hmA })],
    ];
    let t = world();
    for (const [, id, value] of cases) t = withCandidate(t, id, { not_hired_pending: value });
    for (const [kind, who] of [['R', R_], ['HM', HM]] as const) {
      for (const [label, id, value] of cases) {
        const row = listRow(who, id, t);
        expect.soft(!!row, `${kind} ${label}: the candidate is in the list`).toBe(true);
        const a = okBody(read(who, id, t), `${kind} opens ${label}`);
        expect.soft(a['not_hired_pending'], `${kind} ${label}: the record's field equals the list row's ${JSON.stringify(row?.not_hired_pending)}`).toEqual(row?.not_hired_pending);
        if (value === undefined) expect.soft(a['not_hired_pending'], `${kind} ${label}: null`).toBeNull();
        else expect.soft(a['not_hired_pending'], `${kind} ${label}: something waits`).not.toBeNull();
        onlyWho(`${kind} ${label}`, a);
        const text = JSON.stringify(a);
        for (const v of ['zz-stored-name', 'zz-stored@', '"PANEL"', '"hiring_manager"']) expect.soft(text.includes(v), `${kind} ${label}: "${v}" is not in the answer`).toBe(false);
      }
    }
  });
});

test.describe('AC-P7 Company B (server)', () => {
  test('AC-P7 A Recruiter of company B asking for A\'s waiting candidate gets 404 { error: "Not found" } and nothing of A\'s decision; A asking for B\'s waiting candidate gets the same 404', async () => {
    once();
    let t = withCandidate(world(), Q.ready, { not_hired_pending: decision({ kind: 'HIRING_MANAGER', personId: SUB.hm2A }) });
    t = withCandidate(t, Q.bCand, { not_hired_pending: decision({ kind: 'HR' }, { note: 'zz-recui027-b-note' }) });
    for (const [label, who, id, words] of [
      ['B on A\'s ready', B, Q.ready, [SUB.hm2A, 'Ready', 'Mokoena', 'HIRING_MANAGER']],
      ['A on B\'s bCand', R_, Q.bCand, ['Bontle', 'zz-recui027-b-note']],
      ['A\'s hiring manager on B\'s bCand', HM, Q.bCand, ['Bontle', 'zz-recui027-b-note']],
    ] as Array<[string, Caller, string, string[]]>) {
      const r = read(who, id, t);
      expect.soft([statusOf(r), bodyOf(r)], `${label}: 404 Not found`).toEqual([404, { error: 'Not found' }]);
      const text = JSON.stringify(bodyOf(r) ?? null);
      for (const w of words) expect.soft(text.includes(w), `${label}: "${w}" is not in the answer`).toBe(false);
      onlyWho(label, bodyOf(r) as Record<string, any>);
    }
  });
});

// ================================================================ the screen (AC-P3 to AC-P7)
type Fx = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; hire: HireFake | null; record: RecordFake | null };
const DECIDE = 'Decide';
const cand = (hire: HireFake, id: string): Cand => hire.world.cands.find((c) => c.id === id)!;
const OPEN_CANDS: Array<[string, string]> = [['Applied', 'cand-amahle'], ['Screening', 'cand-tariro'], ['Interview', 'cand-tendai'], ['Offer', 'cand-w4']];
const STAGE_TIME = /\b(Overdue|Due today|Due in|Due tomorrow|On track)\b/;

async function asRecruiter(fx: Fx, who: Who = WHO.recruiterA): Promise<void> {
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, who);
}
/** The record shows the waiting look: the line, warning, the clock, one lozenge, no stage-time words in the header. */
async function showsWaiting(page: Page, words: string, label: string): Promise<void> {
  await expect.poll(async () => (await readHeader(page)).lozenge?.words, { message: `${label}: the header says "${words}"` }).toBe(words);
  const h = await readHeader(page);
  expect.soft(h.lozenge?.classes.filter((c) => /^pp-lozenge--/.test(c)), `${label}: the warning look, as the board's card`).toEqual(['pp-lozenge--warning']);
  expect.soft(await drawsClock(page), `${label}: the clock icon, as the board's card`).toBe(true);
  expect.soft(h.lozenges, `${label}: one lozenge (the waiting one replaces the stage time)`).toBe(1);
  expect.soft(await personHeader(page).innerText(), `${label}: no stage-time words in the header`).not.toMatch(STAGE_TIME);
}
/** Nothing waits, as today: no waiting words anywhere on the page. */
async function noWaiting(page: Page, label: string): Promise<void> {
  await quiet(page);
  expect.soft(await main(page).innerText(), `${label}: no "must confirm" line`).not.toMatch(ANY_MUST);
}

test.describe('AC-P3 HR waiting', () => {
  test.beforeEach(noBackendOnly);

  test('AC-P3 A decision waiting for HR on each open stage: the header shows "An HR person must confirm before this is final." with the warning look and the clock icon in place of the stage time; "Not hired" is gone; "Move" stays', async ({ page, signIn, cognito, modules, hire, record }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record };
    for (const [, id] of OPEN_CANDS) waitOn(cand(hire!, id), { kind: 'HR' });
    await asRecruiter(fx);
    for (const [stage, id] of OPEN_CANDS) {
      await openRecord(page, id);
      await quiet(page);
      await showsWaiting(page, PW.hr, stage);
      await expect(pageButton(page, RW.notHired), `${stage}: no Not hired (a second one would be refused, D-RUI-02.32)`).toHaveCount(0);
      await expect(anyNotHired(page), `${stage}: nothing named Not hired anywhere`).toHaveCount(0);
      await expect(pageButton(page, RW.move), `${stage}: Move stays`).toBeVisible();
      expect.soft(record!.reads(id).length, `${stage}: one record read`).toBe(1);
    }
  });

  test('AC-P3 At Interview, Decide offers no "Not hired" choice while a decision waits; with nothing waiting it does (the same page, the same candidate)', async ({ page, signIn, cognito, modules, hire, record }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record };
    const tendai = cand(hire!, 'cand-tendai');
    await asRecruiter(fx);
    // Nothing waits: Decide's choices hold Not hired (today's page).
    await openRecord(page, tendai.id);
    await pageButton(page, DECIDE).click();
    await expect(page.getByRole('radio', { name: 'Not hired', exact: true }), 'nothing waits: Decide offers Not hired').toHaveCount(1);
    // A decision waits for HR: Decide offers no Not hired.
    waitOn(tendai, { kind: 'HR' });
    await openRecord(page, tendai.id);
    await showsWaiting(page, PW.hr, 'Interview');
    await expect(pageButton(page, DECIDE), 'Decide stays (Move to Offer and Book another interview are still choices)').toBeVisible();
    await pageButton(page, DECIDE).click();
    await expect(page.getByRole('radio').first(), 'Decide is open').toBeVisible();
    await expect(anyNotHired(page), 'Decide offers no Not hired while a decision waits').toHaveCount(0);
  });

  test('AC-P3 At 390 the waiting line is visible, inside the screen, not under the top bar and not cut off; Move is too; nothing scrolls sideways', async ({ page, signIn, cognito, modules, hire, record }) => {
    test.skip(!phone(), 'Phone only: the criterion is the 390 wide screen');
    const fx: Fx = { page, signIn, cognito, modules, hire, record };
    waitOn(cand(hire!, 'cand-tendai'), { kind: 'HR' });
    await asRecruiter(fx);
    await openRecord(page, 'cand-tendai');
    await showsWaiting(page, PW.hr, 'phone');
    expect(await onScreenProblems(page, [['the waiting line', 'main .pp-person-header .pp-lozenge'], ['Move', 'main .pp-person-header button']])).toEqual([]);
    expect(await headerLozenge(page).innerText()).toContain(PW.hr);
  });
});

test.describe('AC-P4 Hiring manager waiting', () => {
  test.beforeEach(noBackendOnly);

  test('AC-P4 Waiting for the role\'s hiring manager: "Sipho Ndlovu must confirm before this is final."; for another hiring manager of the company\'s list: that person\'s name; the name comes from GET /v1/roles/options, with no new request', async ({ page, signIn, cognito, modules, hire, record }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record };
    const tendai = cand(hire!, 'cand-tendai');
    await asRecruiter(fx);
    // What the page asks for when nothing waits: the routes it calls.
    const routes = () => [...hire!.calls, ...record!.calls].filter((c) => c.method !== 'OPTIONS').map((c) => `${c.method} ${c.path.replace(/^.*\/v1\//, '/v1/')}`);
    let before = routes().length;
    await openRecord(page, tendai.id);
    await quiet(page);
    const plain = [...new Set(routes().slice(before))].sort();
    for (const [label, personId, name] of [['the role\'s hiring manager', 'hm-sipho', 'Sipho Ndlovu'], ['another hiring manager of the list', 'hm-farai', 'Farai Chikwanha']] as const) {
      waitOn(tendai, { kind: 'HIRING_MANAGER', personId });
      before = routes().length;
      await openRecord(page, tendai.id);
      await quiet(page);
      await showsWaiting(page, must(name), label);
      await expect(pageButton(page, RW.notHired), `${label}: no Not hired`).toHaveCount(0);
      await expect(pageButton(page, RW.move), `${label}: Move stays`).toBeVisible();
      expect.soft([...new Set(routes().slice(before))].filter((r) => !plain.includes(r)), `${label}: no request beyond those with nothing waiting (no GET /v1/roles/{id}, no person lookup)`).toEqual([]);
      expect.soft(await main(page).innerText(), `${label}: the person's id is not on the page`).not.toContain(personId);
    }
    expect(hire!.to('GET', /\/v1\/roles\/(?!options$)[^/]+$/).length, 'the record never reads GET /v1/roles/{id}').toBe(0);
  });

  test('AC-P4 Waiting for a hiring manager whose personId is not in the options list, or when the options read failed: the plain stage-time lozenge and no waiting words, and still no "Not hired"; waiting for HR with the options read failed: the HR line', async ({ page, signIn, cognito, modules, hire, record }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record };
    const tendai = cand(hire!, 'cand-tendai');
    await asRecruiter(fx);
    await openRecord(page, tendai.id);
    await quiet(page);
    const today = await readHeader(page);
    expect(today.lozenge?.words, 'tendai shows a stage time today').toMatch(STAGE_TIME);
    const unchanged = async (label: string) => {
      const h = await readHeader(page);
      expect.soft([h.lozenge?.words, h.lozenge?.classes, h.lozenges], `${label}: the plain stage-time lozenge, as with nothing waiting`).toEqual([today.lozenge?.words, today.lozenge?.classes, today.lozenges]);
      await noWaiting(page, label);
      await expect(pageButton(page, RW.notHired), `${label}: still no Not hired (a decision waits, D-RUI-02.32)`).toHaveCount(0);
      await expect(pageButton(page, RW.move), `${label}: Move stays`).toBeVisible();
    };
    waitOn(tendai, { kind: 'HIRING_MANAGER', personId: 'hm-nobody-known' });
    await openRecord(page, tendai.id);
    await quiet(page);
    await unchanged('a personId nobody in the list has');
    expect.soft(await main(page).innerText(), 'the unknown id is not on the page').not.toContain('hm-nobody-known');
    hire!.refuse({ method: 'GET', path: /\/v1\/roles\/options$/, status: 500, once: false });
    waitOn(tendai, { kind: 'HIRING_MANAGER', personId: 'hm-sipho' });
    await openRecord(page, tendai.id);
    await quiet(page);
    await unchanged('the role\'s manager, with the options read failed');
    waitOn(tendai, { kind: 'HR' });
    await openRecord(page, tendai.id);
    await quiet(page);
    await showsWaiting(page, PW.hr, 'HR, with the options read failed');
  });
});

test.describe('AC-P5 Recorded here', () => {
  test.beforeEach(noBackendOnly);

  for (const [label, id, first, byHr, words] of [
    ['waits for HR', 'cand-tariro', 'Tariro', true, PW.hr],
    ['waits for the role\'s hiring manager', 'cand-amahle', 'Amahle', false, must('Sipho Ndlovu')],
  ] as const) {
    test(`AC-P5 Recording Not hired on the record with a pending answer (${label}): the dialog closes, the record is read once more and shows "${words}" with no Not hired; a reload shows the same`, async ({ page, signIn, cognito, modules, hire, record }) => {
      const fx: Fx = { page, signIn, cognito, modules, hire, record };
      (byHr ? hire!.secondConfirmationByHr : hire!.secondConfirmation).add(id);
      await asRecruiter(fx);
      await openRecord(page, id);
      await quiet(page);
      await noWaiting(page, 'before');
      const reads = record!.reads(id).length;
      await pageButton(page, RW.notHired).click();
      const d = page.getByRole('dialog', { name: `${first} not hired`, exact: true });
      await expect(d).toBeVisible();
      await d.getByRole('radio', { name: 'Not the right skills', exact: true }).check();
      await d.getByRole('button', { name: RW.recordNotHired, exact: true }).click();
      await expect(d).toBeHidden();
      await showsWaiting(page, words, label);
      await quiet(page);
      const posts = hire!.to('POST', /\/not-hired$/);
      expect.soft(posts.map((c) => c.status), 'one Not hired, answered 200 (pending)').toEqual([200]);
      expect.soft(record!.reads(id).length - reads, 'the record is read once more after the 200 (no new read added, S-2)').toBe(1);
      await expect(pageButton(page, RW.notHired), 'no Not hired after recording one that waits').toHaveCount(0);
      await expect(page.getByText(RW.saveFail, { exact: true }), 'no failure line').toHaveCount(0);
      await page.reload();
      await expect(personHeader(page)).toBeVisible();
      await showsWaiting(page, words, `${label}, after a reload`);
      await expect(pageButton(page, RW.notHired)).toHaveCount(0);
    });
  }
});

test.describe('AC-P6 Nothing waits', () => {
  test.beforeEach(noBackendOnly);

  test('AC-P6 With nothing waiting (null), each open stage shows today\'s stage-time lozenge and both "Not hired" and "Move"; no waiting words', async ({ page, signIn, cognito, modules, hire, record }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record };
    await asRecruiter(fx);
    for (const [stage, id] of OPEN_CANDS) {
      await openRecord(page, id);
      await noWaiting(page, stage);
      const h = await readHeader(page);
      expect.soft(h.lozenge?.words ?? '', `${stage}: no waiting line in the header`).not.toMatch(ANY_MUST);
      await expect(pageButton(page, RW.notHired), `${stage}: Not hired`).toBeVisible();
      await expect(pageButton(page, RW.move), `${stage}: Move`).toBeVisible();
    }
  });

  test('AC-P6 A Hired or Not hired record whose row still carries a waiting decision shows "Hired" or "Not hired" as today, never the waiting line (rule 3: open stages only)', async ({ page, signIn, cognito, modules, hire, record }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record };
    const nomvula = cand(hire!, 'cand-nomvula');
    waitOn(nomvula, { kind: 'HR' });
    const kagiso = cand(hire!, 'cand-kagiso');
    kagiso.stage = 'HIRED';
    waitOn(kagiso, { kind: 'HIRING_MANAGER', personId: 'hm-sipho' });
    await asRecruiter(fx);
    for (const [id, words] of [['cand-nomvula', RW.notHired], ['cand-kagiso', RW.hired]] as const) {
      await openRecord(page, id);
      await noWaiting(page, id);
      expect.soft((await readHeader(page)).lozenge?.words, `${id}: ${words}`).toBe(words);
    }
  });
});

test.describe('AC-P7 Company B (screen)', () => {
  test.beforeEach(noBackendOnly);

  test('AC-P7 A Recruiter of company B (Recruitment on for this test) typing A\'s waiting candidate id sees only "This candidate could not be found.": no waiting line, no name of A', async ({ page, signIn, cognito, modules, hire, record }) => {
    const fx: Fx = { page, signIn, cognito, modules, hire, record };
    waitOn(cand(hire!, 'cand-tendai'), { kind: 'HIRING_MANAGER', personId: 'hm-sipho' });
    modules!.answers.B = ['onboarding', 'recruitment'];
    await asRecruiter(fx, WHO.recruiterB);
    await openRecord(page, 'cand-tendai');
    await expect(main(page).getByText(RW.notFound, { exact: true })).toBeVisible();
    await expect(personHeader(page)).toHaveCount(0);
    await noWaiting(page, 'B on A\'s candidate');
    const html = await page.content();
    for (const n of ['Tendai', 'Ncube', 'Sipho Ndlovu', 'hm-sipho']) expect.soft(html, n).not.toContain(n);
    const last = record!.reads('cand-tendai').at(-1)!;
    expect([last.email, last.status]).toEqual([WHO.recruiterB.email, 404]);
  });
});

/**
 * Company B on A's candidate address, on dev (rec-ui-02.13, NH-312). The branch is decided by what the page does after the address is
 * opened, never by the sidebar read right after sign-in: in the company walk of PR 627 that read came before the sidebar had filled
 * in, took "Recruitment off" for a company with Recruitment on and then waited for /hr on a page that stayed on the record address.
 * Within 20 s the page must either send B to /hr or show "This candidate could not be found." on the record address; anything else
 * (A's record, a blank or loading page, another message) fails here and says what the page showed. The decision is read twice, with
 * the page left to settle in between, and the second read is the branch. Then: the branch is logged and kept as an annotation; on
 * "not found" the words show and the address is still the record's; on "sent away" the address is /hr; on both, no person header and
 * no link to A's candidate. The caller then checks nothing of A in its own terms.
 */
async function companyBLands(page: Page, tag: string, candidate: string): Promise<'not found' | 'sent away'> {
  const notFound = main(page).getByText(RW.notFound, { exact: true });
  const read = async (): Promise<string> => {
    const path = new URL(page.url()).pathname;
    if (path === '/hr') return 'sent away';
    if (await notFound.isVisible()) return 'not found';
    return `neither: at ${path}, ${(await personHeader(page).count()) ? 'a person header is drawn (A\'s record?)' : 'no person header'}, main reads "${norm(await main(page).innerText().catch(() => '')).slice(0, 120)}"`;
  };
  const settle = async (): Promise<'not found' | 'sent away'> => {
    let got = '';
    await expect.poll(async () => (got = await read()), { timeout: 20_000, message: `${tag} company B: the page must send B to /hr or show "${RW.notFound}" on the record address` }).toMatch(/^(not found|sent away)$/);
    return got as 'not found' | 'sent away';
  };
  await quiet(page);
  await settle();
  await quiet(page);
  const landed = await settle();
  const branch = landed === 'not found' ? 'Recruitment on: "This candidate could not be found."' : 'Recruitment off: sent to /hr';
  test.info().annotations.push({ type: 'company B', description: branch });
  console.log(`${tag} company B (${test.info().project.name}): ${branch}`);
  if (landed === 'not found') {
    await expect(notFound, `${tag} company B: the not-found words`).toBeVisible();
    expect(new URL(page.url()).pathname, `${tag} company B: still on the record address, not sent anywhere`).toBe(`/hire/candidates/${candidate}`);
  } else {
    await expect(page, `${tag} company B: sent to /hr`).toHaveURL('/hr');
  }
  await expect(personHeader(page), `${tag} company B: no person header (nothing of A's record)`).toHaveCount(0);
  await expect(page.locator(`a[href*="${candidate}"]`), `${tag} company B: no link to A's candidate`).toHaveCount(0);
  return landed;
}

// ================================================================ AC-P8 pepla-dev (judged after merge)
test.describe('AC-P8 pepla-dev', () => {
  test.skip(!ON_DEV, 'AC-P8 runs on pepla-dev only.');
  // Seeded by scripts/ci/seed-dev.py seed_rec_ui_02_7: one role of its own and one candidate per width (the dev step runs every
  // @pepla-dev test once per width and seeds once), each in Interview with a Not hired waiting for any HR person, recorded by a seed id
  // that is no test login (the REC-UI-01.6 dev pattern, D-RUI-01.6e). The test lets its own candidate's decision go at the end.
  type Seeded = { candidate: string; firstName: string; lastName: string };
  type Ids = { role: string; roleTitle: string; recorder: string; seedNote: string; reasonCode: string } & Record<string, unknown>;
  const ALL = JSON.parse(readFileSync(join(__dirname, 'support', 'rec-ui-02', 'pending-dev-ids.json'), 'utf8')) as Ids;
  const mine = (): Seeded => { const d = ALL[test.info().project.name] as Seeded | undefined; if (!d || typeof d !== 'object') throw new Error(`pending-dev-ids.json has no entry for ${test.info().project.name}`); return d; };

  test('AC-P8 @pepla-dev The HR login opens its own seeded candidate whose Not hired waits for HR and sees "An HR person must confirm before this is final." and no "Not hired"; the record answer carries only who it waits on; then the decision is let go from the board and the record shows the stage time again', async ({ page, signIn, hr }) => {
    const s = mine();
    const name = `${s.firstName} ${s.lastName}`;
    const answers: unknown[] = [];
    page.on('response', async (r) => {
      const u = new URL(r.url());
      if (r.request().method() === 'GET' && u.pathname.endsWith(`/v1/candidates/${s.candidate}`) && r.status() === 200) answers.push(await r.json().catch(() => null));
    });
    const cancels: Array<{ path: string; status: number }> = [];
    page.on('response', (r) => { const u = new URL(r.url()); if (r.request().method() === 'POST' && /\/v1\/candidates\/[^/]+\/not-hired\/cancel$/.test(u.pathname)) cancels.push({ path: u.pathname, status: r.status() }); });
    await signIn.open();
    await signIn.signInAs(hr);
    await expect(page).toHaveURL('/hr');
    await openSeededCandidate(page, `/hire/candidates/${s.candidate}`);
    await expect.poll(async () => (await personHeader(page).count()) && (await readHeader(page)).name, { timeout: 20_000 }).toBe(name);
    await showsWaiting(page, PW.hr, 'dev');
    await expect(pageButton(page, RW.notHired)).toHaveCount(0);
    await expect.poll(() => answers.length, { timeout: 10_000 }).toBeGreaterThan(0);
    const a = answers.at(-1) as Record<string, any>;
    expect(a?.['not_hired_pending'], 'the record answer sends who it waits on, and only that').toEqual(HR_WAIT);
    const text = JSON.stringify(a);
    for (const v of [ALL.seedNote, ALL.recorder, ALL.reasonCode]) expect(text.includes(v), `"${v}" (the seeded note, recorder or reason) is not in the answer`).toBe(false);
    // Let the decision go, as the board does (REC-UI-01.4), so the next run starts from the seed again.
    await page.goto(`/hire/pipeline?role=${encodeURIComponent(ALL.role)}&view=board`);
    await expect(page.locator('main h1').first()).toHaveText(ALL.roleTitle);
    await showStage(main(page), 'Interview');
    await card(main(page), name).getByRole('button', { name: `More actions for ${s.firstName}`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Cancel', exact: true }).click();
    await expect.poll(() => cancels.length, { timeout: 20_000 }).toBeGreaterThan(0);
    expect(cancels.map((x) => x.status), 'one let-go, answered 200').toEqual([200]);
    await page.goto(`/hire/candidates/${s.candidate}`);
    await expect.poll(async () => (await personHeader(page).count()) && (await readHeader(page)).name, { timeout: 20_000 }).toBe(name);
    await noWaiting(page, 'dev, after the let-go');
    await expect(pageButton(page, RW.notHired)).toBeVisible();
  });

  test('AC-P8 @pepla-dev Company B\'s HR login opening the seeded waiting candidate\'s address gets "This candidate could not be found." (or is sent away when B has Recruitment off): no waiting line, no name. It fails when E2E_B_HR_* is not set (a skip is not a pass)', async ({ page, signIn }) => {
    const s = mine();
    const email = process.env['E2E_B_HR_EMAIL'], password = process.env['E2E_B_HR_PASSWORD'];
    expect(email && password, 'E2E_B_HR_EMAIL and E2E_B_HR_PASSWORD must be set on the dev run').toBeTruthy();
    const answers: number[] = [];
    page.on('response', (r) => { if (r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith(`/v1/candidates/${s.candidate}`)) answers.push(r.status()); });
    await signIn.open();
    await signIn.signInAs({ email: email!, password: password! });
    await expect(page).toHaveURL('/hr');
    await page.goto(`/hire/candidates/${s.candidate}`);
    // rec-ui-02.13 (NH-312): wait for what the page does, then branch on it and log the branch (see companyBLands).
    await companyBLands(page, 'AC-P8', s.candidate);
    expect(answers.filter((x) => x === 200), 'no 200 answer for A\'s candidate').toEqual([]);
    const html = await page.content();
    expect(html).not.toMatch(ANY_MUST);
    expect(html).not.toContain(s.lastName);
  });
});
