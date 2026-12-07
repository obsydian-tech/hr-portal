import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { ON_DEV, expect, test as plainTest } from './support/fixtures';
import { drawsIcon, enter, quiet, type Who } from './support/rec-ui/harness';
import { runModule } from './support/rec-14/lambda-harness';
import { KIT } from './support/rec-ui-05/kit';
import {
  FLAGS, NEVER, P as P5, ruleTile, test, actionList, main, norm, rows, control, type FlagsFake, type Tile as FakeTile, type Facts,
} from './support/rec-ui-05/flags-fake';
import {
  A, B, C, CC, IV_AT, K, K5, NAME, NOW, O5, OFFER, P, SUB, X, acceptedLock, bodyOf, change, drop, evaluate, lockPk, offerPk, offerRow, put,
  liveLock, statusOf, tileOf, tiles, tilesOf, voteRow, withRows, world, writesOf, IV, type Run, type Tables, type Tile,
} from './support/nh-345/world';

/**
 * NH-345 · Today rows: Open offer, due words, and the offer approval line (REC-UI-05 leftovers L-1, L-3, L-4). Amber, standard lane.
 * Lock acceptance-lock/nh-345. Spec: /mnt/project-files/onboarding-cards/specs/NH-345.md rules 1 to 10, AC-1 to AC-12 (spec check round 1
 * passed with three fixes, applied). Decisions D-345.1 to D-345.7 are in process/PIPELINE-DECISIONS.md. Notes: cards/nh-345.md.
 *
 * Server tests (AC-1 to AC-5a): the real getIntelligenceTiles, after the real hourly job and rule engine, against REC-14's fake AWS over
 * REC-09's world plus this card's offer, lock and interview rows (support/nh-345/world.ts), at REC-15's clock (2026-11-23 12:00 UTC).
 * Each runs once (no screen width). Screen tests (AC-6 to AC-11): the app against REC-UI-05's fakes (support/rec-ui-05/flags-fake.ts, used
 * as it is, only its tiles list is set), at the harness's page time Thu 19 Nov 2026 10:00 in Johannesburg, at 1280 and 390 wide.
 * AC-12 (older locks pass unchanged) is proven by running those suites, not by a test here. No pepla-dev test (D-345.7). Nothing calls
 * Bedrock or any paid AI.
 *
 * Pinned by the test writer where the spec leaves a choice (each is in cards/nh-345.md):
 *  - D-T-345.1 `offer` is exactly { id, requestedBy, draftedByMe } (three keys; requestedBy null when the row has no drafted_by_name); when
 *              there is no offer the tile has no `offer` key at all (not null). The same for the tile's top-level `dueAt` (an ISO string).
 *  - D-T-345.2 The feedback `dueAt` is the due time as feedbackDueAt gives it (toISOString of scheduledAt plus the hours).
 *  - D-T-345.3 On screen "Open offer" is a link or button whose href is /hire/offers/{id}; the row's controls are then exactly the Why link
 *              and "Open offer".
 *  - D-T-345.4 The lozenge is a pp-lozenge inside the row's pp-proposal__row-actions, right before the Open button (the kit order); its icon
 *              is drawn from the same Lucide nodes the harness compares.
 *  - D-T-345.5 AC-10's row "with the longest meta and a lozenge" is two rows: the approval row (which never has a lozenge, rule 8) with the
 *              longest meta, and a feedback row with a long title and a lozenge. The spec asks for both on one row, which rule 8 forbids.
 */

const REPO = join(__dirname, '..', '..', '..');
const read = (...p: string[]) => readFileSync(join(REPO, ...p), 'utf8');
const once = (projectName: string) => {
  plainTest.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS.');
  plainTest.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const APPR = 'RULE-APPROVAL-001';
const EXP = 'RULE-OFFER-001';
const FB = 'RULE-FEEDBACK-001';
const WHY_KEYS = ['rule_id', 'rule_version', 'signals_seen'];
const TIME_WHY_KEYS = ['facts', 'rule_id', 'rule_version', 'signals_seen'];
const say = (r: Run) => `${statusOf(r)} ${JSON.stringify(bodyOf(r)).slice(0, 300)}${r.error ? ` (threw ${r.error.name}: ${r.error.message.slice(0, 200)})` : ''}`;
/** What a caller who wants to act for company `c`, or as person `p`, would put in headers and query. */
const forged = (c: string, p = SUB.recA) => ({
  headers: { 'x-tenant-id': c, 'X-Tenant-Id': c, 'x-company-id': c, 'tenant-id': c, 'x-user-id': p, 'x-person-id': p },
  query: { tenant_id: c, tenantId: c, company_id: c, companyId: c, userId: p, user_id: p, callerId: p, drafted_by: p, draftedBy: p, personId: p },
});

/** Every tile: `why` holds only its own keys, nothing of this card is in it; offer only on the two offer rules; dueAt only on feedback. */
function shapeRules(r: Run, label: string): void {
  const all = tilesOf(r);
  for (const x of all) {
    const keys = Object.keys(x.why ?? {}).sort();
    const time = x.ruleId === 'RULE-SLA-001' || x.ruleId === 'RULE-SLA-002';
    expect.soft([WHY_KEYS.join(), ...(time ? [TIME_WHY_KEYS.join()] : [])], `${label}: ${x.ruleId} ${x.entityId}: why keeps its keys (${keys.join()})`).toContain(keys.join());
    expect.soft(JSON.stringify(x.why), `${label}: ${x.ruleId}: nothing of the offer in why`).not.toMatch(/offer-nh345|requestedBy|draftedByMe|"offer"/);
    if (![APPR, EXP].includes(x.ruleId)) expect.soft('offer' in x, `${label}: ${x.ruleId} ${x.entityId}: no offer key`).toBe(false);
    if (x.ruleId !== FB) expect.soft('dueAt' in x, `${label}: ${x.ruleId} ${x.entityId}: no top-level dueAt`).toBe(false);
  }
}
const ok = (r: Run) => { expect(r.error, say(r)).toBeUndefined(); expect(statusOf(r), say(r)).toBe(200); };
const offerOf = (r: Run, rule: string, cand: string) => tileOf(r, rule, cand)?.offer;
/** The ids of every tile, less this card's fields: what must not change when only an offer read fails or changes. */
const plainTiles = (r: Run) => tilesOf(r).map(({ offer: _o, dueAt: _d, ...rest }) => rest);

// ================================================================ server

plainTest.describe('NH-345 server: the offer and the due time on the tiles', () => {
  plainTest('AC-1 Offer on the approval flag: the live offer waiting for approval, who drafted it, and whether the caller did; why unchanged', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    const r = tiles(C.recruiter, t);
    ok(r);
    expect(tileOf(r, APPR, K.appr), 'the approval flag is there').toBeDefined();
    expect.soft(offerOf(r, APPR, K.appr), 'A\'s Recruiter: the offer id, Lerato Mokoena, not drafted by me').toEqual({ id: O5.appr, requestedBy: NAME.lerato, draftedByMe: false });
    expect.soft(tileOf(r, APPR, K.appr)?.why && Object.keys(tileOf(r, APPR, K.appr)!.why).sort(), 'why keeps exactly its three keys').toEqual(WHY_KEYS);
    shapeRules(r, 'A\'s Recruiter');
    // The same offer read by its drafter (drafted by A's Recruiter now): draftedByMe true; a second Recruiter: false.
    const mineT = change(t, offerPk(O5.appr), 'OFFER', { drafted_by: SUB.recA, drafted_by_name: NAME.thandi });
    expect.soft(offerOf(tiles(C.recruiter, mineT), APPR, K.appr), 'read by its drafter').toEqual({ id: O5.appr, requestedBy: NAME.thandi, draftedByMe: true });
    expect.soft(offerOf(tiles(CC.rec2, mineT), APPR, K.appr), 'read by another Recruiter of A').toEqual({ id: O5.appr, requestedBy: NAME.thandi, draftedByMe: false });
    // draftedByMe comes from the sign-in only: the second Recruiter naming the drafter in headers and query is still not the drafter.
    const fake = tiles(CC.rec2, mineT, forged(A, SUB.recA));
    ok(fake);
    expect.soft(offerOf(fake, APPR, K.appr), 'the drafter named in headers and query: still false').toEqual({ id: O5.appr, requestedBy: NAME.thandi, draftedByMe: false });
    // The drafter's name missing on the row: requestedBy null.
    const noName = change(t, offerPk(O5.appr), 'OFFER', { drafted_by_name: undefined });
    expect.soft(offerOf(tiles(C.recruiter, noName), APPR, K.appr), 'no drafted_by_name: requestedBy null').toEqual({ id: O5.appr, requestedBy: null, draftedByMe: false });
  });

  plainTest('AC-2 Offer on the expiry flag: the sent offer close to expiry carries its id; an old state code read as SENT counts', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    const r = tiles(C.recruiter, t);
    ok(r);
    expect(tileOf(r, EXP, K.offer), 'the expiry flag is there').toBeDefined();
    expect.soft(offerOf(r, EXP, K.offer), 'the sent offer, drafted by this Recruiter').toEqual({ id: O5.sent, requestedBy: NAME.thandi, draftedByMe: true });
    expect.soft(offerOf(tiles(CC.rec2, t), EXP, K.offer), 'read by another Recruiter').toEqual({ id: O5.sent, requestedBy: NAME.thandi, draftedByMe: false });
    // An old offer row still says OFFER_SENT: the offer states file reads it as SENT.
    const old = change(t, offerPk(O5.sent), 'OFFER', { state: 'OFFER_SENT' });
    expect.soft(offerOf(tiles(C.recruiter, old), EXP, K.offer), 'state OFFER_SENT (read as SENT)').toEqual({ id: O5.sent, requestedBy: NAME.thandi, draftedByMe: true });
    shapeRules(r, 'A\'s Recruiter');
  });

  plainTest('AC-3 No offer when it is not that offer: no lock, the accepted lock, a missing row, another company\'s or candidate\'s row, the wrong state; a failed read keeps every flag; the request writes nothing', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    const base = tiles(C.recruiter, t);
    ok(base);
    const cases: Array<[string, Tables, string, string]> = [
      ['no lock row', drop(t, lockPk(A, K.appr), 'LOCK'), APPR, K.appr],
      ['the lock an accepted offer leaves (no live_offer_id)', put(t, acceptedLock(A, K.appr, O5.appr)), APPR, K.appr],
      ['the lock names an offer row that is not there', change(t, lockPk(A, K.appr), 'LOCK', { live_offer_id: 'offer-nh345missing00001' }), APPR, K.appr],
      ['the offer row is another company\'s', change(t, offerPk(O5.appr), 'OFFER', { tenant_id: B }), APPR, K.appr],
      ['the offer row has no company', change(t, offerPk(O5.appr), 'OFFER', { tenant_id: undefined }), APPR, K.appr],
      ['the offer row is another candidate\'s', change(put(t, offerRow(O5.other, K.noEmail, { state: 'WAITING_APPROVAL' })), lockPk(A, K.appr), 'LOCK', { live_offer_id: O5.other }), APPR, K.appr],
      ['the approval flag, the offer already SENT', change(t, offerPk(O5.appr), 'OFFER', { state: 'SENT' }), APPR, K.appr],
      ['the approval flag, the offer APPROVED', change(t, offerPk(O5.appr), 'OFFER', { state: 'APPROVED' }), APPR, K.appr],
      ['the approval flag, the lock names a second offer that is SENT', change(put(t, offerRow(O5.apprSent, K.appr, { state: 'SENT' })), lockPk(A, K.appr), 'LOCK', { live_offer_id: O5.apprSent }), APPR, K.appr],
      ['the expiry flag, the offer WAITING_APPROVAL', change(t, offerPk(O5.sent), 'OFFER', { state: 'WAITING_APPROVAL' }), EXP, K.offer],
      ['the expiry flag, the offer WITHDRAWN', change(t, offerPk(O5.sent), 'OFFER', { state: 'WITHDRAWN' }), EXP, K.offer],
      ['the expiry flag, an old state code IN_APPROVAL', change(t, offerPk(O5.sent), 'OFFER', { state: 'IN_APPROVAL' }), EXP, K.offer],
    ];
    for (const [label, world2, rule, cand] of cases) {
      const r = tiles(C.recruiter, world2);
      ok(r);
      const x = tileOf(r, rule, cand);
      expect.soft(x, `${label}: the flag is still there`).toBeDefined();
      expect.soft(x && 'offer' in x, `${label}: no offer key`).toBe(false);
      expect.soft(JSON.stringify(bodyOf(r)), `${label}: no offer id of that candidate anywhere in the answer`).not.toContain(cand === K.appr ? O5.appr : O5.sent);
      expect.soft(plainTiles(r), `${label}: every flag as before`).toEqual(plainTiles(base));
    }
    // The other candidate keeps its offer while one candidate's offer is refused.
    const one = tiles(C.recruiter, drop(t, lockPk(A, K.appr), 'LOCK'));
    expect.soft(offerOf(one, EXP, K.offer), 'the expiry flag keeps its offer').toEqual({ id: O5.sent, requestedBy: NAME.thandi, draftedByMe: true });
    // A failing read: the flag stays, without offer; the answer is 200 with every flag.
    for (const [label, pk, rule, cand] of [
      ['the lock read fails', lockPk(A, K.appr), APPR, K.appr], ['the offer read fails', offerPk(O5.sent), EXP, K.offer],
    ] as const) {
      const r = tiles(C.recruiter, t, { failPk: pk });
      ok(r);
      expect.soft(r.calls.some((c: any) => c.service === 'dynamodb' && c.op === 'GetItem' && JSON.stringify(c.input?.Key ?? {}).includes(pk)), `${label}: the read was tried`).toBe(true);
      expect.soft(plainTiles(r), `${label}: every flag is there, as before`).toEqual(plainTiles(base));
      expect.soft('offer' in (tileOf(r, rule, cand) ?? { offer: 1 }), `${label}: that flag has no offer`).toBe(false);
      const otherRule = rule === APPR ? EXP : APPR, otherCand = cand === K.appr ? K.offer : K.appr;
      expect.soft(offerOf(r, otherRule, otherCand), `${label}: the other offer flag keeps its offer`).toBeDefined();
    }
    // The tiles request writes nothing.
    expect.soft(writesOf(base), 'the tiles request writes nothing').toEqual([]);
    shapeRules(base, 'A\'s Recruiter');
  });

  plainTest('AC-4 Feedback due time: the due time of the very person the title names, from the candidate\'s own feedback hours; nobody past due, no flag', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    const at = (iso: string, hours: number) => new Date(Date.parse(iso) + hours * 3_600_000).toISOString();
    // A's feedback hours are 24. Two interviews: Sizwe (p2) owes since IV early + 24 h, Thandi Mokoena (p1) since IV late + 24 h.
    const r = tiles(C.recruiter, t);
    ok(r);
    const x = tileOf(r, FB, K5.fb);
    expect(x, 'the feedback flag is there').toBeDefined();
    expect.soft(x?.title, 'the title names the first person who owes').toBe('Feedback overdue from Sizwe');
    expect.soft(x?.dueAt, 'dueAt is that person\'s interview time plus 24 hours').toBe(at(IV_AT.early, 24));
    // Sizwe has voted: the title names Thandi Mokoena now, and dueAt is her interview's due time.
    const voted = withRows(t, [voteRow(K5.fb, IV.early, P.p2)]);
    const v = tileOf(tiles(C.recruiter, voted), FB, K5.fb);
    expect.soft(v?.title, 'after Sizwe\'s vote the title names Thandi Mokoena').toBe('Feedback overdue from Thandi Mokoena');
    expect.soft(v?.dueAt, 'and dueAt is her interview time plus 24 hours').toBe(at(IV_AT.late, 24));
    // Company B keeps the default 48 hours: a different due time for an interview at the same time.
    const b = tiles(C.recruiterB, t);
    ok(b);
    expect.soft(tileOf(b, FB, K5.fbB)?.dueAt, 'B\'s candidate: interview time plus the default 48 hours').toBe(at(IV_AT.b, 48));
    // Everyone has voted, the engine runs again: no flag, and no dueAt anywhere.
    const all = withRows(t, [voteRow(K5.fb, IV.early, P.p2), voteRow(K5.fb, IV.late, P.p1)]);
    const e = evaluate(all, [K5.fb]);
    expect(e.error, 'the engine runs').toBeUndefined();
    const none = tiles(C.recruiter, e.tables);
    ok(none);
    expect.soft(tileOf(none, FB, K5.fb), 'nobody past due: no feedback flag').toBeUndefined();
    // A flag still showing from the last run while nobody owes any more: no dueAt key.
    const stale = tileOf(tiles(C.recruiter, all), FB, K5.fb);
    if (stale) expect.soft('dueAt' in stale, 'a flag whose people have all voted: no dueAt').toBe(false);
    for (const [label, run] of [['A', r], ['B', b], ['A after the votes', none]] as const) shapeRules(run, label);
    expect.soft(writesOf(r), 'the tiles request writes nothing').toEqual([]);
  });

  plainTest('AC-5a Hiring manager: only their own candidates\' tiles, and an offer only on those; draftedByMe from their own sign-in', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    const hm = tiles(C.hmC1, t);
    ok(hm);
    const hmCands = [...new Set(tilesOf(hm).map((x) => x.entityId))].sort();
    expect.soft(hmCands, 'hmA: only hmA\'s candidates').toEqual([K.appr, K.offer, K5.fb].sort());
    expect.soft(offerOf(hm, APPR, K.appr), 'hmA: the approval flag of their candidate carries its offer').toEqual({ id: O5.appr, requestedBy: NAME.lerato, draftedByMe: false });
    expect.soft(JSON.stringify(bodyOf(hm)), 'hmA: nothing of hm2A\'s candidate or offer').not.toMatch(new RegExp(`${K5.hm2}|${O5.hm2}`));
    const hm2 = tiles(C.hmOther, t);
    ok(hm2);
    expect.soft([...new Set(tilesOf(hm2).map((x) => x.entityId))], 'hm2A: only hm2A\'s candidate').toEqual([K5.hm2]);
    // Asking for hmA's candidates in the query (owner, role, a person in headers) never widens it.
    const asked = tiles(C.hmOther, t, { query: { ownerId: SUB.hmA, role: 'TA', limit: '100', userId: SUB.hmA }, headers: { 'x-user-id': SUB.hmA } });
    ok(asked);
    expect.soft(tilesOf(asked).filter((x) => x.entityId !== K5.hm2).map((x) => x.entityId), 'hm2A asking for hmA\'s in the query: nothing of hmA\'s').toEqual([]);
    expect.soft(JSON.stringify(bodyOf(asked)), 'and no offer id of hmA\'s candidates').not.toMatch(new RegExp(`${O5.appr}|${O5.sent}`));
    expect.soft(offerOf(hm2, APPR, K5.hm2), 'hm2A drafted it: draftedByMe true').toEqual({ id: O5.hm2, requestedBy: NAME.hm2, draftedByMe: true });
    expect.soft(JSON.stringify(bodyOf(hm2)), 'hm2A: no offer id of hmA\'s candidates').not.toMatch(new RegExp(`${O5.appr}|${O5.sent}`));
    // A Recruiter sees hm2A's candidate's offer, not drafted by them.
    expect.soft(offerOf(tiles(C.recruiter, t), APPR, K5.hm2), 'A\'s Recruiter: hm2A\'s offer, not mine').toEqual({ id: O5.hm2, requestedBy: NAME.hm2, draftedByMe: false });
    // A manager with no candidates, and an approver who only holds the tick, get no offer at all.
    const ap = tiles({ name: 'Approver', groups: ['perm-approve-offers'], sub: X.ap1 } as any, t);
    expect.soft(statusOf(ap), 'an approver with only the tick is refused the tiles (as today)').toBe(403);
    expect.soft(JSON.stringify(bodyOf(ap) ?? null), 'and gets no offer id').not.toMatch(/offer-nh345/);
    for (const [label, run] of [['hmA', hm], ['hm2A', hm2]] as const) shapeRules(run, label);
  });

  plainTest('AC-5 Company walk: B\'s Recruiter gets only B\'s offer ids, whatever A\'s rows say and whatever company headers and query name; the tiles file names no rule id', async ({}, testInfo) => {
    once(testInfo.project.name);
    const t = world();
    const aIds = new RegExp([O5.appr, O5.sent, O5.hm2, O5.aForB, O5.other, OFFER.appr, OFFER.main].join('|'));
    // B plainly, and B naming A in headers and query: B's own offer on B's approval flag.
    for (const [label, o] of [['plainly', {}], ['naming A in headers and query', forged(A)]] as const) {
      const r = tiles(C.recruiterB, t, o);
      ok(r);
      expect.soft(offerOf(r, APPR, K.offerB), `B ${label}: B's own offer`).toEqual({ id: O5.b, requestedBy: NAME.bDrafter, draftedByMe: false });
      expect.soft(JSON.stringify(bodyOf(r)), `B ${label}: no offer id of A`).not.toMatch(aIds);
      expect.soft(tilesOf(r).filter((x) => 'offer' in x).map((x) => (x.offer as any).id), `B ${label}: the only offer ids are B's`).toEqual([O5.b]);
      shapeRules(r, `B ${label}`);
    }
    // A's offer row for B's candidate, named by B's own lock: not B's row, so no offer.
    const trap = change(put(t, offerRow(O5.aForB, K.offerB, { company: A, state: 'WAITING_APPROVAL' })), lockPk(B, K.offerB), 'LOCK', { live_offer_id: O5.aForB });
    for (const [label, o] of [['plainly', {}], ['naming A in headers and query', forged(A)]] as const) {
      const r = tiles(C.recruiterB, trap, o);
      ok(r);
      expect.soft(tileOf(r, APPR, K.offerB), `B's lock names A's row (${label}): the flag is there`).toBeDefined();
      expect.soft('offer' in (tileOf(r, APPR, K.offerB) ?? { offer: 1 }), `B's lock names A's row (${label}): no offer`).toBe(false);
      expect.soft(JSON.stringify(bodyOf(r)), `B's lock names A's row (${label}): no offer id of A`).not.toMatch(aIds);
    }
    // A lock under A's key for B's candidate, naming A's row for that candidate: B (naming A) still reads B's own lock.
    const aKey = put(t, offerRow(O5.aForB, K.offerB, { company: A, state: 'WAITING_APPROVAL' }), liveLock(A, K.offerB, O5.aForB));
    const r2 = tiles(C.recruiterB, aKey, forged(A));
    ok(r2);
    expect.soft(offerOf(r2, APPR, K.offerB), 'A\'s lock for B\'s candidate, B naming A: B\'s own offer').toEqual({ id: O5.b, requestedBy: NAME.bDrafter, draftedByMe: false });
    expect.soft(JSON.stringify(bodyOf(r2)), 'and no offer id of A').not.toMatch(aIds);
    // A's Recruiter, plainly and naming B: none of B's offer ids.
    for (const [label, o] of [['plainly', {}], ['naming B in headers and query', forged(B)]] as const) {
      const r = tiles(C.recruiter, aKey, o);
      ok(r);
      expect.soft(JSON.stringify(bodyOf(r)), `A ${label}: no offer id of B`).not.toContain(O5.b);
      expect.soft(offerOf(r, APPR, K.appr), `A ${label}: A's own offer`).toEqual({ id: O5.appr, requestedBy: NAME.lerato, draftedByMe: false });
    }
    // No AWS call of B's run names A's company in a key.
    const keys = tiles(C.recruiterB, aKey, forged(A)).calls.filter((c: any) => c.service === 'dynamodb').map((c: any) => JSON.stringify(c.input?.Key ?? {}));
    expect.soft(keys.filter((k: string) => k.includes(`TENANT#${A}#`)), 'B\'s run reads no key of A').toEqual([]);
    // rec-09 AC-1: the tiles file names no rule id.
    const src = read('lambda', 'getIntelligenceTiles', 'index.js');
    expect.soft(src.match(/['"`]RULE-[A-Z]+-\d+['"`]/g) ?? [], 'the tiles file names no rule id in code').toEqual([]);
  });

  plainTest('AC-3 the shared helper: pendingFeedback still answers a list of person ids (the rule engine reads it)', async ({}, testInfo) => {
    once(testInfo.project.name);
    const ivs = [
      { interviewId: 'i1', status: 'SCHEDULED', scheduledAt: '2026-11-20T08:00:00.000Z', panelMemberIds: ['p-a', 'p-b'] },
      { interviewId: 'i2', status: 'COMPLETED', scheduledAt: '2026-11-21T08:00:00.000Z', panelMemberIds: ['p-c'] },
    ];
    const run = runModule([{ fn: 'pendingFeedback', args: [ivs, [{ interviewId: 'i1', voterId: 'p-b' }], { feedbackDueHours: 24 }, Date.parse('2026-11-23T12:00:00.000Z')] }], { module: join(REPO, 'lambda', 'shared', 'flag-people.mjs') });
    expect(run.importError, 'flag-people.mjs imports').toBeUndefined();
    expect(run.results[0]?.value, 'the same answer as before: the ids of the people who owe, in panel order').toEqual(['p-a', 'p-c']);
  });
});

// ================================================================ screen

const NOW_PAGE = Date.UTC(2026, 10, 19, 8, 0, 0); // the harness's page time: Thu 19 Nov 2026 10:00 in Johannesburg
const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
const phone = () => test.info().project.name === 'phone-390';
type Fx = { page: Page; signIn: Parameters<typeof enter>[1]; cognito: Parameters<typeof enter>[2]; modules: Parameters<typeof enter>[3]; hire: Parameters<typeof enter>[4]; flags: FlagsFake | null };

/** A Recruiter who also holds the Approve offers tick (company A). */
const RECRUITER_APPROVER: Who = {
  ...P5.recruiter, email: 'nomsa.mabena@sunbird-bakery.co.za', givenName: 'Nomsa', familyName: 'Mabena', full: 'Nomsa Mabena',
  groups: ['hr_staff', 'perm-recruitment', 'perm-approve-offers'],
};
const OFFER_ID = 'offer-5e3a91c2-0000-4000-8000-000000000345';
const OFFER_ID_2 = 'offer-5e3a91c2-0000-4000-8000-000000000346';
const W = { openOffer: 'Open offer', openCandidate: 'Open candidate', why: 'Why Batsi flagged this' };

async function as(fx: Fx, who: Who = P5.recruiter): Promise<void> {
  fx.flags?.assign(who);
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, who);
}
/** Today with these tiles, every row shown ("View all" pressed when there are more than five). */
async function today(fx: Fx, list: FakeTile[], shown = list.length): Promise<void> {
  fx.flags!.tiles = list;
  const { page } = fx;
  await page.goto('/hr');
  await expect(rows(page).first()).toBeVisible();
  await quiet(page);
  const all = main(page).getByRole('button', { name: /^View all \d+$/ });
  if (await all.count()) await all.first().click();
  await expect(rows(page)).toHaveCount(shown);
}
type Extra = { offer?: unknown; dueAt?: unknown };
/** A rule tile of company A with this card's extra fields (as the server sends them, top level). */
function tile(id: string, cand: string, name: string, ruleId: string, title: string, stage: string, seen: Array<{ signal: string; value: unknown }>, extra: Extra = {}, facts?: Facts): FakeTile {
  return { ...ruleTile('A', cand, name, ruleId, title, stage, seen, 4, undefined, facts), id, ...extra } as FakeTile;
}
const offer = (id = OFFER_ID, requestedBy: string | null = 'Lerato Mokoena', draftedByMe = false) => ({ id, requestedBy, draftedByMe });
const age = (n: number) => [{ signal: 'APPROVAL_STEP_AGE', value: n }];
const approval = (id: string, extra: Extra, seen = age(3), cand = 'cand-w4', name = 'Dineo Kruger') => tile(id, cand, name, APPR, 'Offer approval waiting', 'OFFER', seen, extra);
const expiry = (id: string, extra: Extra, cand = 'cand-kagiso', name = 'Kagiso Molefe') => tile(id, cand, name, EXP, 'Offer expires Friday', 'OFFER', [{ signal: 'OFFER_DAYS_TO_EXPIRY', value: 1 }], extra);
const overTime = (id: string, dueAt: string, cand = 'cand-bongani', name = 'Bongani Mthembu') => tile(id, cand, name, 'RULE-SLA-001', 'Over time in Interview', 'INTERVIEW', [{ signal: 'SLA_STATUS', value: 'BREACHED' }], {},
  { stage: 'INTERVIEW', daysInStage: 9, enteredStageOn: '2026-11-10', limitHours: 96, dueAt, limitVersion: 3 });
const waiting = (id: string, dueAt: string, cand = 'cand-ayanda', name = 'Ayanda Mkhize') => tile(id, cand, name, 'RULE-SLA-002', 'Waiting too long in Screening', 'SCREENING', [{ signal: 'SLA_STATUS', value: 'AT_RISK' }], {},
  { stage: 'SCREENING', daysInStage: 6, enteredStageOn: '2026-11-13', limitHours: 192, dueAt, limitVersion: 5 });
const feedback = (id: string, dueAt: unknown, cand = 'cand-tendai', name = 'Tendai Ncube', person = 'Thabo Khumalo') => tile(id, cand, name, FB, `Feedback overdue from ${person}`, 'INTERVIEW', [{ signal: 'FEEDBACK_HOURS_OVERDUE', value: 30 }], dueAt === undefined ? {} : { dueAt });

/** Each row of Today: title, meta, its lozenge (words, tone, where it sits) and its controls. */
async function rowFacts(page: Page) {
  return rows(page).evaluateAll((els) => els.map((el) => {
    const t = (s: Element | null) => (s?.textContent ?? '').replace(/[\s ]+/g, ' ').trim();
    const shown = (e: Element) => { const r = (e as HTMLElement).getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    // A lozenge counts only when it is really there to read: drawn at a readable size, not visually hidden, not cut off.
    const readable = (e: Element) => {
      const r = (e as HTMLElement).getBoundingClientRect();
      return r.width > 8 && r.height > 8 && !e.closest('.pp-visually-hidden, [hidden], [aria-hidden="true"]') && (e as HTMLElement).scrollWidth <= (e as HTMLElement).clientWidth + 1;
    };
    const loz = [...el.querySelectorAll('.pp-lozenge')].filter(readable);
    // Child lock nh-345.1 (NH-347 U-14): the row's More actions button is NH-347's; this card's control lists leave it out.
    const controls = [...el.querySelectorAll('a, button')].filter(shown).filter((b) => b.getAttribute('aria-label') !== 'More actions');
    return {
      title: t(el.querySelector('.pp-proposal__title')), meta: t(el.querySelector('.pp-proposal__meta')),
      lozenges: loz.map((l) => ({ words: t(l), tone: [...l.classList].filter((c) => /^pp-lozenge--/.test(c)).join(' ') })),
      controls: controls.map((b) => t(b)),
      hrefs: controls.map((b) => (b as HTMLAnchorElement).getAttribute('href')),
    };
  }));
}

test.describe('NH-345 screen: Today rows', () => {
  test.beforeEach(noBackendOnly);

  test('AC-6 Open offer: rows whose flag has an offer have one "Open offer" to that offer and the Why link; without it "Open candidate" as today; Today asks nothing of /v1/offers', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const fx = { page, signIn, cognito, modules, hire, flags };
    const offerCalls: string[] = [];
    page.on('request', (q) => { if (/\/v1\/offers(\/|\?|$)/.test(new URL(q.url()).pathname)) offerCalls.push(`${q.method()} ${q.url()}`); });
    await page.context().route((u) => /\/v1\/offers(\/|$)/.test(u.pathname), (route) => route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify({ error: 'Not found' }) }));
    await as(fx);
    await today(fx, [approval('t-appr', { offer: offer() }), expiry('t-exp', { offer: offer(OFFER_ID_2, 'Thandi Dube', true) }), approval('t-appr-none', {}, age(3), 'cand-tariro', 'Tariro Moyo'), expiry('t-exp-none', {}, 'cand-amahle', 'Amahle Dlamini')]);
    const got = await rowFacts(page);
    const want = [
      { controls: [W.why, W.openOffer], href: `/hire/offers/${OFFER_ID}` }, { controls: [W.why, W.openOffer], href: `/hire/offers/${OFFER_ID_2}` },
      { controls: [W.why, W.openCandidate], href: '/hire/candidates/cand-tariro' }, { controls: [W.why, W.openCandidate], href: '/hire/candidates/cand-amahle' },
    ];
    for (const [i, w] of want.entries()) {
      expect.soft([...got[i]!.controls].sort(), `row ${i + 1} (${got[i]!.meta}): its controls`).toEqual([...w.controls].sort());
      expect.soft(got[i]!.hrefs.filter((h) => h && !h.startsWith('/hire/why/')), `row ${i + 1}: where the button goes`).toEqual([w.href]);
    }
    expect.soft(offerCalls, 'Today asks nothing of /v1/offers').toEqual([]);
    await control(rows(page).nth(0), W.openOffer).click();
    await expect(page).toHaveURL(new RegExp(`/hire/offers/${OFFER_ID}$`));
    // Without any offer the approval and expiry rows are as today.
    await today(fx, [approval('t-appr', {}), expiry('t-exp', {})]);
    expect.soft((await rowFacts(page)).map((r) => [...r.controls].sort()), 'no offer: Open candidate on both').toEqual([[W.openCandidate, W.why], [W.openCandidate, W.why]]);
    // An offer with no usable id is no offer.
    await today(fx, [approval('t-appr', { offer: { id: '', requestedBy: 'Lerato Mokoena', draftedByMe: false } }), expiry('t-exp', { offer: { requestedBy: 'x' } })]);
    expect.soft((await rowFacts(page)).map((r) => [...r.controls].sort()), 'an offer without an id: Open candidate on both').toEqual([[W.openCandidate, W.why], [W.openCandidate, W.why]]);
  });

  test('AC-7 Approval meta: "Approve offer:" only for someone with the Approve offers tick who did not draft it; Requested by and Waiting parts; the Overview note shows the same and no lozenge', async ({ page, signIn, cognito, modules, hire, flags, record }) => {
    const fx = { page, signIn, cognito, modules, hire, flags };
    record?.assign(RECRUITER_APPROVER); // the record fixture (rec-ui-02.3, used as it is) answers the people it is told about
    const list = [
      approval('m1', { offer: offer() }),
      approval('m2', { offer: offer(OFFER_ID, 'Lerato Mokoena', true) }, age(3), 'cand-kagiso', 'Kagiso Molefe'),
      approval('m3', { offer: offer(OFFER_ID, null) }, age(3), 'cand-tendai', 'Tendai Ncube'),
      approval('m4', { offer: offer() }, age(1), 'cand-bongani', 'Bongani Mthembu'),
      approval('m5', { offer: offer() }, [], 'cand-ayanda', 'Ayanda Mkhize'),
      approval('m6', { offer: offer() }, age(0), 'cand-amahle', 'Amahle Dlamini'),
      approval('m7', {}, age(3), 'cand-tariro', 'Tariro Moyo'),
    ];
    await as(fx, RECRUITER_APPROVER);
    await today(fx, list);
    expect((await rowFacts(page)).map((r) => r.meta), 'with the Approve offers tick').toEqual([
      'Approve offer: Dineo Kruger · Requested by Lerato Mokoena · Waiting 3 days',
      'Kagiso Molefe · Requested by Lerato Mokoena · Waiting 3 days',
      'Approve offer: Tendai Ncube · Waiting 3 days',
      'Approve offer: Bongani Mthembu · Requested by Lerato Mokoena · Waiting 1 day',
      'Approve offer: Ayanda Mkhize · Requested by Lerato Mokoena',
      'Approve offer: Amahle Dlamini · Requested by Lerato Mokoena',
      'Tariro Moyo · Offer',
    ]);
    expect.soft((await rowFacts(page)).flatMap((r) => r.lozenges), 'no lozenge on an approval row').toEqual([]);
    // The Overview note of Dineo Kruger: the same meta, no lozenge.
    await page.goto('/hire/candidates/cand-w4');
    const note = main(page).locator('.pp-section-message--agent');
    await expect(note).toHaveCount(1);
    expect.soft(norm(await note.innerText()), 'the Overview note').toContain('Approve offer: Dineo Kruger · Requested by Lerato Mokoena · Waiting 3 days');
    await expect(note.locator('.pp-lozenge')).toHaveCount(0);
  });

  test('AC-7 Approval meta without the tick: the candidate\'s name first, never "Approve offer:"', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const fx = { page, signIn, cognito, modules, hire, flags };
    await as(fx);
    // Dineo Kruger also has a feedback flag and an Over time flag with due times: their rows get lozenges, their notes never do.
    await today(fx, [
      approval('m1', { offer: offer() }), approval('m3', { offer: offer(OFFER_ID, null) }, age(1), 'cand-tendai', 'Tendai Ncube'),
      feedback('fb-w4', '2026-11-17T06:00:00.000Z', 'cand-w4', 'Dineo Kruger'), overTime('ot-w4', '2026-11-14T08:00:00.000Z', 'cand-w4', 'Dineo Kruger'),
    ]);
    const facts = await rowFacts(page);
    expect(facts.filter((r) => r.title === 'Offer approval waiting').map((r) => r.meta)).toEqual(['Dineo Kruger · Requested by Lerato Mokoena · Waiting 3 days', 'Tendai Ncube · Waiting 1 day']);
    expect(facts.filter((r) => r.title !== 'Offer approval waiting').map((r) => r.lozenges.map((l) => l.words).join()), 'the rows of the two time-bound flags have their lozenges').toEqual(['Overdue by 2 days', 'Overdue by 5 days']);
    await page.goto('/hire/candidates/cand-w4');
    const note = main(page).locator('.pp-section-message--agent');
    await expect(note).toHaveCount(3);
    const notesText = norm(await main(page).locator('.pp-section-message--agent').allInnerTexts().then((t) => t.join(' | ')));
    expect.soft(notesText).toContain('Dineo Kruger · Requested by Lerato Mokoena · Waiting 3 days');
    expect.soft(notesText).not.toContain('Approve offer');
    await expect(note.locator('.pp-lozenge'), 'never a lozenge on an Overview note').toHaveCount(0);
    expect.soft(notesText, 'and no due words in the notes').not.toMatch(/Overdue by|Due today|Due in \d/);
  });

  test('AC-8 Due words: each rule\'s words, tone and icon by South African calendar days at the page time; none where the table says none; never a 0', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const fx = { page, signIn, cognito, modules, hire, flags };
    const D = 'pp-lozenge--danger', Wn = 'pp-lozenge--warning';
    // [tile, words or null, tone, icon]
    const cases: Array<[FakeTile, string | null, string?, string?]> = [
      [overTime('o5', '2026-11-14T08:00:00.000Z'), 'Overdue by 5 days', D, 'clock-alert'],
      [overTime('o1', '2026-11-18T08:00:00.000Z'), 'Overdue by 1 day', D, 'clock-alert'],
      [overTime('o0', '2026-11-19T05:00:00.000Z'), 'Overdue', D, 'clock-alert'],
      [overTime('oL', '2026-11-19T12:00:00.000Z'), null],
      [overTime('oS', '2026-11-17T22:30:00.000Z'), 'Overdue by 1 day', D, 'clock-alert'], // 18 Nov 00:30 in Johannesburg
      [waiting('w2', '2026-11-21T08:00:00.000Z'), 'Due in 2 days', Wn, 'clock'],
      [waiting('w1', '2026-11-20T06:00:00.000Z'), 'Due in 1 day', Wn, 'clock'],
      [waiting('w0', '2026-11-19T15:00:00.000Z'), 'Due today', Wn, 'clock'],
      [waiting('wP', '2026-11-19T07:00:00.000Z'), null],
      [waiting('wS', '2026-11-19T22:30:00.000Z'), 'Due in 1 day', Wn, 'clock'], // 20 Nov 00:30 in Johannesburg
      [feedback('f0', '2026-11-19T06:00:00.000Z'), 'Due today', Wn, 'clock'],
      [feedback('f2', '2026-11-17T06:00:00.000Z'), 'Overdue by 2 days', D, 'clock-alert'],
      [feedback('f1', '2026-11-18T09:00:00.000Z'), 'Overdue by 1 day', D, 'clock-alert'],
      [feedback('fL', '2026-11-19T09:00:00.000Z'), null],
      [feedback('fS', '2026-11-18T22:30:00.000Z'), 'Due today', Wn, 'clock'], // 19 Nov 00:30 in Johannesburg
      [feedback('fN', undefined), null],
      [feedback('fX', 'not a date'), null],
      // Every other rule: no lozenge, even with a due time in the past on the tile.
      [approval('a', { offer: offer(), dueAt: '2026-11-17T06:00:00.000Z' }), null],
      [expiry('e', { offer: offer(OFFER_ID_2), dueAt: '2026-11-17T06:00:00.000Z' }), null],
      [tile('q', 'cand-amahle', 'Amahle Dlamini', 'RULE-QUIET-001', 'Amahle Dlamini has gone quiet', 'APPLIED', [{ signal: 'DAYS_SINCE_HEARD_FROM', value: 5 }], { dueAt: '2026-11-17T06:00:00.000Z' }), null],
      [tile('m', 'cand-w3', 'Pule Maseko', 'RULE-MISSED-001', 'Missed interview', 'INTERVIEW', [{ signal: 'INTERVIEW_MISSED', value: true }], { dueAt: '2026-11-17T06:00:00.000Z' }), null],
      [tile('p', 'cand-s3', 'Vusi Naidoo', 'RULE-PANEL-001', 'Panel split on Vusi Naidoo', 'INTERVIEW', [{ signal: 'PANEL_SCORE_SPREAD', value: 2.5 }], { dueAt: '2026-11-17T06:00:00.000Z' }), null],
      [tile('s', 'cand-bongani', 'Bongani Mthembu', 'RULE-STRONGNO-001', 'Strong no from Sipho Ndlovu: read before deciding', 'INTERVIEW', [{ signal: 'STRONG_NO_COUNT', value: 1 }], { dueAt: '2026-11-17T06:00:00.000Z' }), null],
      [tile('d', 'cand-tariro', 'Tariro Moyo', 'RULE-DECISION-001', 'Decision needed on Tariro Moyo', 'SCREENING', [{ signal: 'ALL_INTERVIEWS_DONE', value: true }], { dueAt: '2026-11-17T06:00:00.000Z' }), null],
    ];
    await as(fx);
    await today(fx, cases.map((c) => c[0]));
    const got = await rowFacts(page);
    for (const [i, [t0, words, tone]] of cases.entries()) {
      const label = `row ${i + 1} (${t0.ruleId} ${t0.id})`;
      expect.soft(got[i]!.lozenges, label).toEqual(words === null ? [] : [{ words, tone }]);
    }
    for (const r of got) for (const l of r.lozenges) expect.soft(l.words, 'never a 0').not.toMatch(/\b0 days?\b|Overdue by 0|Due in 0/);
    // The icons.
    for (const [i, [, words, , icon]] of cases.entries()) {
      if (!words || !icon) continue;
      expect.soft(await drawsIcon(rows(page).nth(i).locator('.pp-lozenge'), icon), `row ${i + 1}: the ${icon} icon`).toBe(true);
    }
  });

  test('AC-9 Not built: no Schedule interview row or button, no "Reply due", no "Requested by" without an offer, no lozenge on the rows rule 8 lists (the seeded flags)', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const fx = { page, signIn, cognito, modules, hire, flags };
    await as(fx, RECRUITER_APPROVER);
    const seeded = flags!.tiles; // REC-UI-05's seeded world: no offer, no top-level dueAt; the two time flags carry facts
    await today(fx, seeded, FLAGS.length); // the hidden tiles and B's are not rows
    const got = await rowFacts(page);
    const text = norm(await actionList(page).innerText());
    for (const w of ['Schedule interview', 'Schedule an interview', 'Reply due', 'Requested by', 'Approve offer', W.openOffer]) expect.soft(text, `no "${w}"`).not.toContain(w);
    const withLoz = got.filter((r) => r.lozenges.length).map((r) => [r.title, r.lozenges.map((l) => l.words).join()]);
    expect.soft(withLoz, 'lozenges only on the two time flags (their facts carry due times)').toEqual([['Over time in Interview', 'Overdue by 5 days'], ['Waiting too long in Screening', 'Due in 2 days']]);
    expect.soft(got.map((r) => r.controls.filter((c) => c !== W.why)), 'every seeded row keeps Open candidate').toEqual(got.map(() => [W.openCandidate]));
  });

  test('AC-10 Phone: at 390 the longest approval line, a long feedback row with its lozenge, and their buttons are visible, not under the top bar, no sideways scroll', async ({ page, signIn, cognito, modules, hire, flags }) => {
    test.skip(!phone(), 'Phone only: rule 10.');
    const fx = { page, signIn, cognito, modules, hire, flags };
    await as(fx, RECRUITER_APPROVER);
    await today(fx, [
      approval('long', { offer: offer(OFFER_ID, 'Nomathemba Ramaphosa-Dlamini') }, age(12), 'cand-w4', 'Dineo Kruger-Mahlangu Nkosazana'),
      feedback('fb', '2026-11-07T06:00:00.000Z', 'cand-tendai', 'Tendai Ncube', 'Nomathemba Ramaphosa-Dlamini'),
      overTime('ot', '2026-11-14T08:00:00.000Z'),
    ]);
    const got = await rowFacts(page);
    expect(got[0]!.meta).toBe('Approve offer: Dineo Kruger-Mahlangu Nkosazana · Requested by Nomathemba Ramaphosa-Dlamini · Waiting 12 days');
    expect(got[1]!.lozenges).toEqual([{ words: 'Overdue by 12 days', tone: 'pp-lozenge--danger' }]);
    const problems = await page.evaluate(async () => {
      const out: string[] = [];
      const width = document.documentElement.clientWidth;
      const bar = document.querySelector('pp-top-navigation')?.getBoundingClientRect();
      const list = document.querySelector('main [role="list"][aria-label="My actions today"]');
      const targets = [...(list?.querySelectorAll<HTMLElement>('.pp-proposal__title, .pp-proposal__meta, .pp-lozenge, a, button') ?? [])];
      if (!targets.length) out.push('no rows');
      for (const el of targets) {
        el.scrollIntoView({ block: 'center', inline: 'nearest' });
        await new Promise((go) => requestAnimationFrame(() => requestAnimationFrame(go)));
        const b = el.getBoundingClientRect();
        const label = `${el.className || el.tagName} "${(el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)}"`;
        if (b.width <= 0 || b.height <= 0) { out.push(`${label} is not drawn`); continue; }
        if (b.left < -1 || b.right > width + 1) out.push(`${label} is cut off sideways (${Math.round(b.left)} to ${Math.round(b.right)})`);
        if (bar && b.top < bar.bottom - 1 && b.bottom > 0) out.push(`${label} is under the top bar`);
        if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible') out.push(`${label} is clipped`);
        const x = Math.min(Math.max(b.left + b.width / 2, 1), width - 1), y = Math.min(Math.max(b.top + b.height / 2, 1), innerHeight - 1);
        const hit = document.elementFromPoint(x, y);
        if (hit && !el.contains(hit) && !hit.contains(el)) out.push(`${label} is covered by ${hit.tagName.toLowerCase()}.${String(hit.className).slice(0, 40)}`);
      }
      window.scrollTo(0, 0);
      if (document.documentElement.scrollWidth > width + 1) out.push(`the page scrolls sideways (${document.documentElement.scrollWidth} wide)`);
      return out;
    });
    expect(problems).toEqual([]);
  });

  test('AC-11 Kit match and words: the lozenge sits in the row\'s actions right before the button, as the kit Dashboard row; pp-* only; only the wording table\'s words', async ({ page, signIn, cognito, modules, hire, flags }) => {
    const fx = { page, signIn, cognito, modules, hire, flags };
    await as(fx, RECRUITER_APPROVER);
    await today(fx, [approval('a', { offer: offer() }), feedback('f0', '2026-11-19T06:00:00.000Z'), overTime('o1', '2026-11-18T08:00:00.000Z'), waiting('w2', '2026-11-21T08:00:00.000Z')]);
    const kit = (KIT.screens as Record<string, Record<string, readonly string[]>>)[phone() ? 'Dashboard (phone)' : 'Dashboard']!;
    const known = new Set(Object.values(kit).flat());
    const shape = await rows(page).evaluateAll((els) => els.map((el) => {
      const acts = el.querySelector('.pp-proposal__row-actions');
      // Child lock nh-345.1 (NH-347 U-14): the More actions button (on its own or inside its menu element) is left out, as the Why link is.
      const more = (c: Element) => (c.matches('button') ? c : c.querySelector(':scope > button'))?.getAttribute('aria-label') === 'More actions';
      const kids = acts ? [...acts.children].filter((c) => !more(c)).map((c) => (c.classList.contains('pp-lozenge') ? 'lozenge' : c.matches('a[href^="/hire/why/"]') ? 'why' : c.matches('a, button') ? 'button' : c.tagName.toLowerCase())) : [];
      const classes = [...new Set([el, ...el.querySelectorAll('*')].flatMap((e) => [...e.classList]).filter((c) => c.startsWith('pp-')))];
      const other = [...new Set([...el.querySelectorAll('*')].flatMap((e) => [...e.classList]).filter((c) => !/^(pp-|ng-|lucide)/.test(c)))];
      return { kids, classes, other, lozInActions: el.querySelectorAll('.pp-proposal__row-actions > .pp-lozenge').length, loz: el.querySelectorAll('.pp-lozenge').length };
    }));
    expect.soft(shape.map((s) => s.kids.filter((k) => k !== 'why')), 'row actions: the lozenge then the button (kit order); the approval row a button only').toEqual([['button'], ['lozenge', 'button'], ['lozenge', 'button'], ['lozenge', 'button']]);
    expect.soft(shape.map((s) => s.loz === s.lozInActions), 'every lozenge sits directly in the row\'s actions').toEqual([true, true, true, true]);
    for (const [i, s] of shape.entries()) {
      expect.soft(s.classes.filter((c) => /^pp-lozenge/.test(c) && !known.has(c)), `row ${i + 1}: lozenge classes are the kit's`).toEqual([]);
      expect.soft(s.other, `row ${i + 1}: no class outside the design system`).toEqual([]);
    }
    expect.soft(known.has('pp-lozenge--danger') && known.has('pp-lozenge--warning') && known.has('pp-proposal__row-actions'), 'the kit Dashboard has these parts').toBe(true);
    // Words: the lozenges and buttons say only the table's words; nothing that may never show.
    const got = await rowFacts(page);
    const LOZ = /^(Overdue by \d+ days?|Overdue|Due today|Due in \d+ days?)$/;
    for (const r of got) {
      for (const l of r.lozenges) expect.soft(l.words, 'a lozenge word from the table').toMatch(LOZ);
      for (const c of r.controls) expect.soft([W.why, W.openOffer, W.openCandidate], 'a control word from the table').toContain(c);
    }
    expect.soft(norm(await actionList(page).innerText()), 'no word that may never show').not.toMatch(NEVER);
    // Rule 9: the new words are not written in the Today page file.
    const home = read('pepla-web', 'src', 'app', 'features', 'hr', 'hr-home.page.ts');
    for (const w of ['Open offer', 'Approve offer', 'Requested by', 'Waiting ', 'Overdue by', 'Due in', 'Due today']) expect.soft(home, `hr-home.page.ts does not hold "${w}"`).not.toContain(w);
  });
});
