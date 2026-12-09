import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { LAMBDA, REPO, runModule } from './support/rec-03/lambda-harness';
import { iv } from './support/rec-03/move';
import { C } from './support/rec-03/callers';
import {
  C as C10, NAME as NAME10, PENDING, STATE as STATE10, WHO, claimsOf, proposal, rowsOf as rowsOf10, runDirect, tables as tables10, withRows, type Who,
} from './support/rec-10/harness';
import {
  A, B, ENDED, OFFER_LIVE, OLD_LIVE, OPEN, REASON, RELEASED, SALARY, FIRST, LAST, TABLE,
  anyWrite, bodyOf, cand, changed, isOfferRead, confirm, describe, eventsOf, failGetOf, historyOf, keysIn, lock, lockPk, logLinesNaming, move, newOffer,
  notHired, offerId, offerReads, oldOffer, person, readsOf, rowAt, sagaOf, statusOf, withOffer, withSecond, world,
  type Run, type Tables,
} from './support/nh-355/world';

/**
 * NH-355 · Back from Offer and Not hired must see today's offers (follow-up F-1 of NH-354). Red. Server only.
 * One test per acceptance criterion, written from the card before any code. Spec: /mnt/project-files/onboarding-cards/specs/NH-355.md
 * (spec check round 2 passed: NH-355-spec-check-2.md). Notes: cards/nh-355.md. Review page:
 * /mnt/project-files/onboarding-cards/nh-355/NH-355-tests-for-review.md (the bar: "What these tests must catch").
 *
 * AC-1 to AC-8 run the real advanceCandidateStage and recordNotHired handlers (and through them move-candidate.mjs, record-not-hired.mjs and
 * the new live-offer.mjs) in a fresh Node process each call, against REC-03's fake AWS over REC-03's world (companies A and B with the real
 * Standard pack). New-shape offers and locks are written the way createOffer writes them (support/nh-355/world.ts). AC-9 runs the real
 * runApprovedAction over REC-10's world. AC-10 reads files as text, imports live-offer.mjs, and compares this change with develop. Nothing
 * calls AWS or any AI. No screen and no dev test (D-355.5, D-355.8): each test runs once, at 1280.
 *
 * Pinned by the test writer where the spec leaves a choice (each is in cards/nh-355.md):
 *  - T-355.1 "Nothing written" is: no DynamoDB write (the one-time settings lock of REC-12 left out), no event, no queue, no Lambda, and no
 *            state-table row changed.
 *  - T-355.2 A DynamoDB error on the lock, offer-row or old-row read ends in a server error (a 5xx answer or a thrown handler), never 200 or
 *            409, and nothing is written. The failing call is found by its key on a clean run of the same request, so the test does not pin how
 *            many other reads come first.
 *  - T-355.3 "One log line" (AC-6) is: exactly one log line names the offer id; its {...} part holds the keys candidate_id, offer_id and
 *            reason and no other key; it holds the candidate id, and no name, email, salary, role title or company id.
 *  - T-355.4 "Reads only these" (AC-8) is judged on the reads that touch an offer (a lock key, an OFFER# row, the old CANDIDATE#/OFFER row,
 *            by key or anywhere in the call): they come after the candidate's own read, the lock first, the offer row only of the id the lock
 *            names, the old row last; each is a consistent read. When an open offer is found the old row may or may not be read.
 *  - T-355.5 Forward moves and moves back between other stages are judged on a candidate that has an open offer, so a check added to them
 *            shows twice: in the answer and in the reads.
 *  - T-355.6 AC-10's file checks look at a change that carries this card's test files (merge-base with origin/develop, as nh-255 AC-7 does),
 *            so a later card's change is not judged here. offers.mjs is pinned by the older locks rec-05.5 AC-9 (a) and rec-16 AC-6 (c); this
 *            file pins no text or hash (standing list line 14).
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/** 409 OFFER_LIVE and nothing written (T-355.1). */
function refusedLive(label: string, before: Tables, r: Run) {
  expect.soft([statusOf(r), bodyOf(r)], `${label}: 409 OFFER_LIVE (${describe(r)})`).toEqual([409, OFFER_LIVE]);
  expect.soft(anyWrite(r).map((c: any) => `${c.service} ${c.op ?? c.detailType ?? ''}`), `${label}: nothing written or sent`).toEqual([]);
  expect.soft(changed(before, r.tables), `${label}: no state row changed`).toEqual([]);
}
/** A move that happened as REC-03 judges it, with the offer rows left as they were. */
function moved(label: string, before: Tables, r: Run, o: { id: string; from: string; to: string; keep?: [string, string][] }) {
  expect.soft(statusOf(r), `${label}: 200 (${describe(r)})`).toBe(200);
  expect.soft(sagaOf(r.tables, o.id)?.['currentStage'], `${label}: the stage is ${o.to}`).toBe(o.to);
  const h = historyOf(r.tables, o.id).filter((x) => !historyOf(before, o.id).some((y) => y['SK'] === x['SK']));
  expect.soft(h.length, `${label}: one new history row`).toBe(1);
  expect.soft([h[0]?.['from'] ?? h[0]?.['fromStage'], h[0]?.['to'] ?? h[0]?.['toStage'], h[0]?.['reason']], `${label}: the history row says from, to and the reason`).toEqual([o.from, o.to, REASON]);
  const ev = eventsOf(r);
  expect.soft(ev.map((e) => e.detailType), `${label}: one CandidateMoved and no other event`).toEqual(['CandidateMoved']);
  kept(label, before, r, o.keep ?? []);
}
/** A Not hired that happened as REC-02 judges it, with the offer rows left as they were. */
function decided(label: string, before: Tables, r: Run, o: { id: string; from: string; keep?: [string, string][] }) {
  expect.soft(statusOf(r), `${label}: 200 (${describe(r)})`).toBe(200);
  const s = sagaOf(r.tables, o.id) ?? {};
  expect.soft([s['currentStage'], s['stage_before_not_hired'], s['reason_code']], `${label}: Not hired, from ${o.from}, with the reason`).toEqual(['NOT_HIRED', o.from, 'ROLE_CLOSED']);
  expect.soft(String(s['not_hired_at'] ?? ''), `${label}: not_hired_at is a time`).toMatch(ISO);
  expect.soft(s['not_hired_pending'], `${label}: no pending decision left`).toBeUndefined();
  const h = historyOf(r.tables, o.id).filter((x) => !historyOf(before, o.id).some((y) => y['SK'] === x['SK']));
  expect.soft(h.length, `${label}: one new history row`).toBe(1);
  expect.soft(eventsOf(r).map((e) => e.detailType), `${label}: one CandidateNotHired and no other event`).toEqual(['CandidateNotHired']);
  kept(label, before, r, o.keep ?? []);
}
function kept(label: string, before: Tables, r: Run, keys: [string, string][]) {
  for (const [pk, sk] of keys) expect.soft(rowAt(r.tables, pk, sk), `${label}: ${pk.replace(/#.*#/, '#…#')} / ${sk} is untouched`).toEqual(rowAt(before, pk, sk));
}
const offerKeys = (id: string, o: string): [string, string][] => [[`OFFER#${o}`, 'OFFER'], [lockPk(A, id), 'LOCK']];
/** Forged company values in every place a request can carry one (the company comes from the sign-in only). */
const forged = (c: string) => ({ headers: { 'x-tenant-id': c, 'X-Tenant-Id': c, 'tenant-id': c, tenant_id: c }, query: { tenant_id: c, tenantId: c, companyId: c } });

test.describe('NH-355 back from Offer and Not hired see today\'s offers (Lambda tests)', () => {
  // ---------------------------------------------------------------- AC-1

  test('AC-1 Move back from Offer with a new-shape offer DRAFT, WAITING_APPROVAL, APPROVED or SENT: 409 OFFER_LIVE, nothing written', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(4 * 60_000);
    const cases = OPEN.map((s) => ({ s, id: cand(`AC1${s}`), ...withOffer(cand(`AC1${s}`), 'OFFER', s) }));
    // Stored under an old offer name (prod before REC-03's migration): still Offer, still blocked.
    const old = { s: 'SENT', id: cand('AC1OLDNAME'), ...withOffer(cand('AC1OLDNAME'), 'OFFER_APPROVAL', 'SENT') };
    // Lock check round 1, O-1: the OFFER# row's state is read through mapState (D-355.1): an old code stored on it still counts as open.
    const mapped = ['OFFER_SENT', 'IN_APPROVAL'].map((s) => ({ s, id: cand(`AC1M${s}`), ...withOffer(cand(`AC1M${s}`), 'OFFER', s) }));
    const t = withSecond(world([...cases, old, ...mapped].flatMap((c) => c.rows)), false);
    for (const c of cases) refusedLive(`back from Offer to Interview, offer ${c.s}`, t, move(C.recruiter, c.id, 'INTERVIEW', t));
    for (const c of mapped) {
      refusedLive(`back from Offer, OFFER# row stored as ${c.s} (mapState)`, t, move(C.recruiter, c.id, 'INTERVIEW', t));
      refusedLive(`Not hired, OFFER# row stored as ${c.s} (mapState)`, t, notHired(C.recruiter, c.id, t));
    }
    refusedLive('back from a stored OFFER_APPROVAL to Interview, offer SENT', t, move(C.recruiter, old.id, 'INTERVIEW', t));
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 Move back from Offer with a new-shape offer DECLINED, EXPIRED or WITHDRAWN and the lock released: 200 as today, offer and lock untouched', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const cases = RELEASED.map((s) => ({ s, id: cand(`AC2${s}`), ...withOffer(cand(`AC2${s}`), 'OFFER', s, { released: true }) }));
    const t = world(cases.flatMap((c) => c.rows));
    for (const c of cases) {
      moved(`back from Offer, offer ${c.s}, lock released`, t, move(C.recruiter, c.id, 'INTERVIEW', t), { id: c.id, from: 'OFFER', to: 'INTERVIEW', keep: offerKeys(c.id, c.offer) });
    }
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 Not hired (no second person): an open new-shape offer is 409 OFFER_LIVE in any open stage, nothing written; an ended one is 200 as today', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(4 * 60_000);
    const open = OPEN.map((s) => ({ s, stage: 'OFFER', id: cand(`AC3${s}`), ...withOffer(cand(`AC3${s}`), 'OFFER', s) }));
    // Already moved out of Offer while the offer stayed open (F-1 as it happens today): Not hired in any open stage is still refused.
    const strays = [['INTERVIEW', 'SENT'], ['SCREENING', 'DRAFT'], ['APPLIED', 'APPROVED']].map(([stage, s]) => ({ s: s!, stage: stage!, id: cand(`AC3X${stage}`), ...withOffer(cand(`AC3X${stage}`), stage!, s!) }));
    const ended = RELEASED.map((s) => ({ s, id: cand(`AC3E${s}`), ...withOffer(cand(`AC3E${s}`), 'OFFER', s, { released: true }) }));
    const t = withSecond(world([...open, ...strays, ...ended].flatMap((c) => c.rows)), false);
    for (const c of [...open, ...strays]) refusedLive(`Not hired in ${c.stage}, offer ${c.s}`, t, notHired(C.recruiter, c.id, t));
    for (const c of ended) decided(`Not hired in Offer, offer ${c.s}, lock released`, t, notHired(C.recruiter, c.id, t), { id: c.id, from: 'OFFER', keep: offerKeys(c.id, c.offer) });
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 Not hired with a second person: recording with an open offer is 409 and no pending; confirming after an offer was made is 409 and the pending stays; after withdrawal 200', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(6 * 60_000);
    // Recording while an offer is open.
    const open = OPEN.map((s) => ({ s, id: cand(`AC4R${s}`), ...withOffer(cand(`AC4R${s}`), 'OFFER', s) }));
    const t = withSecond(world(open.flatMap((c) => c.rows)), true);
    for (const c of open) {
      const r = notHired(C.recruiter, c.id, t);
      refusedLive(`recording Not hired, offer ${c.s}`, t, r);
      expect.soft(sagaOf(r.tables, c.id)?.['not_hired_pending'], `recording Not hired, offer ${c.s}: no pending decision`).toBeUndefined();
    }
    // A decision recorded with no offer, then an offer made, then the other person confirms.
    const id = cand('AC4CONFIRM');
    const base = withSecond(world([person(id, 'OFFER')]), true);
    const recorded = notHired(C.recruiter, id, base);
    expect(statusOf(recorded), `with no offer, recording waits for the second person (${describe(recorded)})`).toBe(200);
    const pending = sagaOf(recorded.tables, id)?.['not_hired_pending'];
    expect(pending, 'a pending decision is stored').toBeTruthy();
    for (const s of OPEN) {
      const o = offerId();
      const t2 = structuredClone(recorded.tables);
      t2[TABLE.state]!.push(newOffer(o, id, s), lock(id, o));
      const r = confirm(C.hmC1, id, t2);
      refusedLive(`confirming after an offer was made, offer ${s}`, t2, r);
      const saga = sagaOf(r.tables, id) ?? {};
      expect.soft(saga['currentStage'], `confirming, offer ${s}: the candidate stays in Offer`).toBe('OFFER');
      expect.soft(saga['not_hired_pending'], `confirming, offer ${s}: the pending decision stays as it was`).toEqual(pending);
      expect.soft(eventsOf(r).filter((e) => e.detailType === 'CandidateNotHired'), `confirming, offer ${s}: no CandidateNotHired`).toEqual([]);
    }
    // The offer is withdrawn (state WITHDRAWN, lock released, as offers.mjs does): the same confirm goes through.
    const o = offerId();
    const t3 = structuredClone(recorded.tables);
    t3[TABLE.state]!.push(newOffer(o, id, 'WITHDRAWN'), lock(id, null));
    const done = confirm(C.hmC1, id, t3);
    decided('confirming after the offer was withdrawn', t3, done, { id, from: 'OFFER', keep: offerKeys(id, o) });
    expect.soft(sagaOf(done.tables, id)?.['confirmed_by'], 'confirmed by the hiring manager').toBe(C.hmC1.sub);
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 Company walk: B\'s lock, offer and old row never block A, and A\'s never block B; the lock key comes from the sign-in; B on A\'s candidate is 404 with no offer read', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(6 * 60_000);
    const both = (label: string, t: Tables, caller: typeof C.recruiter, id: string, x = {}) => {
      moved(`${label}: move back`, t, move(caller, id, 'INTERVIEW', t, x), { id, from: 'OFFER', to: 'INTERVIEW' });
      decided(`${label}: Not hired`, t, notHired(caller, id, t, x), { id, from: 'OFFER' });
    };
    // B holds a lock, an open offer and an old live row for a candidate id that is A's candidate. A has none.
    const x = cand('AC5SAMEID');
    const ob = offerId();
    const tb = withSecond(withSecond(world([person(x, 'OFFER'), newOffer(ob, x, 'SENT', { company: B }), lock(x, ob, { keyCompany: B }), oldOffer(x, 'SENT', { company: B })]), false), false, B);
    both('A\'s candidate, B holds a lock, an offer and an old row for the same id', tb, C.recruiter, x);
    both('the same, with B named in the headers and query', tb, C.recruiter, x, forged(B));

    // (a) B acts on B's candidate Y; A holds a lock for Y under A's key and an open A offer naming Y.
    const y = cand('AC5BY');
    const oa = offerId();
    const ta = withSecond(world([person(y, 'OFFER', B), newOffer(oa, y, 'SENT', { company: A }), lock(y, oa, { keyCompany: A })]), false, B);
    both('(a) B\'s candidate, A holds a lock and an open offer naming it', ta, C.recruiterB, y);
    both('(a) the same, with A named in the headers and query', ta, C.recruiterB, y, forged(A));
    // Control: B's own lock and open offer for Y do stop B (so the 200s above are the company check, not a missing check).
    const ob2 = offerId();
    const own = withSecond(world([person(y, 'OFFER', B), newOffer(ob2, y, 'SENT', { company: B }), lock(y, ob2, { keyCompany: B })]), false, B);
    refusedLive('control: B\'s own open offer stops B\'s move back', own, move(C.recruiterB, y, 'INTERVIEW', own));
    refusedLive('control: B\'s own open offer stops B\'s Not hired', own, notHired(C.recruiterB, y, own));

    // (b) A lock under B's own key, stamped B (as createOffer stamps it), names an offer row that is A's.
    const oa2 = offerId();
    const tbb = withSecond(world([person(y, 'OFFER', B), newOffer(oa2, y, 'SENT', { company: A }), lock(y, oa2, { keyCompany: B, rowCompany: B })]), false, B);
    both('(b) B\'s own lock names an offer row of company A', tbb, C.recruiterB, y);

    // (d) D-355.2 step 2: a lock row under A's key that is not stamped as A's own (tenant_id B) is not trusted, even naming an open A offer.
    const w = cand('AC5FOREIGNLOCK');
    const ow = offerId();
    const td = withSecond(world([person(w, 'OFFER'), newOffer(ow, w, 'SENT'), lock(w, ow, { keyCompany: A, rowCompany: B })]), false);
    both('(d) a lock under A\'s key stamped with company B', td, C.recruiter, w);

    // (c) B's caller on A's candidate, which has an open A offer: 404 before any offer read.
    const z = cand('AC5AZ');
    const c = withOffer(z, 'OFFER', 'SENT');
    const tc = world(c.rows);
    for (const [label, r] of [['move back', move(C.recruiterB, z, 'INTERVIEW', tc)], ['Not hired', notHired(C.recruiterB, z, tc)]] as const) {
      expect.soft(statusOf(r), `(c) B on A's candidate, ${label}: 404 (${describe(r)})`).toBe(404);
      expect.soft(offerReads(r).map((x) => `${x.pk} / ${x.sk}`), `(c) B on A's candidate, ${label}: no lock, offer or old row is read`).toEqual([]);
      expect.soft(changed(tc, r.tables), `(c) ${label}: nothing changed`).toEqual([]);
    }
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 A lock naming a missing, another candidate\'s, another company\'s, WITHDRAWN or ACCEPTED offer does not block; one log line with ids and a reason only', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(5 * 60_000);
    const other = cand('AC6OTHERCAND');
    const kinds: { label: string; rows: (id: string, o: string) => any[] }[] = [
      { label: 'missing offer row', rows: (id, o) => [lock(id, o)] },
      { label: 'offer row of another candidate', rows: (id, o) => [newOffer(o, other, 'SENT'), lock(id, o)] },
      { label: 'offer row of company B', rows: (id, o) => [newOffer(o, id, 'SENT', { company: B }), lock(id, o)] },
      { label: 'WITHDRAWN offer, lock not released', rows: (id, o) => [newOffer(o, id, 'WITHDRAWN'), lock(id, o)] },
      { label: 'ACCEPTED offer (the lock is kept)', rows: (id, o) => [newOffer(o, id, 'ACCEPTED'), lock(id, o)] },
      // Lock check round 1, R-1: the other two ended states, read through a lock that was not released.
      { label: 'DECLINED offer, lock not released', rows: (id, o) => [newOffer(o, id, 'DECLINED'), lock(id, o)] },
      { label: 'EXPIRED offer, lock not released', rows: (id, o) => [newOffer(o, id, 'EXPIRED'), lock(id, o)] },
      // Lock check round 1, O-2: an open offer row that names no candidate is not this candidate's (D-355.2 step 2).
      { label: 'open offer row with no candidate_id', rows: (id, o) => [newOffer(o, id, 'SENT', { noCandidate: true }), lock(id, o)] },
    ];
    const cases = kinds.map((k, i) => { const id = cand(`AC6K${i}`); const o = offerId(); return { ...k, id, o, all: [person(id, 'OFFER'), ...k.rows(id, o)] }; });
    const t = withSecond(world(cases.flatMap((c) => c.all)), false);
    for (const c of cases) {
      const runs: [string, Run][] = [['move back', move(C.recruiter, c.id, 'INTERVIEW', t)], ['Not hired', notHired(C.recruiter, c.id, t)]];
      moved(`${c.label}: move back`, t, runs[0]![1], { id: c.id, from: 'OFFER', to: 'INTERVIEW' });
      decided(`${c.label}: Not hired`, t, runs[1]![1], { id: c.id, from: 'OFFER' });
      for (const [route, r] of runs) {
        const lines = logLinesNaming(r, c.o);
        expect.soft(lines.length, `${c.label}, ${route}: exactly one log line names the offer id (${JSON.stringify(lines).slice(0, 300)})`).toBe(1);
        const line = lines[0] ?? '';
        expect.soft(keysIn(line).sort(), `${c.label}, ${route}: the log line holds candidate_id, offer_id and reason only`).toEqual(['candidate_id', 'offer_id', 'reason']);
        expect.soft(line, `${c.label}, ${route}: the log line names the candidate`).toContain(c.id);
        for (const secret of [FIRST, LAST, String(SALARY), 'nokuthula', 'Junior baker', A, B]) {
          expect.soft(line, `${c.label}, ${route}: the log line does not hold "${secret}"`).not.toContain(secret);
        }
        expect.soft(logLinesNaming(r, String(SALARY)).concat(logLinesNaming(r, LAST)), `${c.label}, ${route}: no log line holds the salary or the name`).toEqual([]);
      }
    }
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 Old rows: one the migration moved (moved_to) never blocks; without moved_to, today\'s live states block and OFFER_CREATED does not', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(8 * 60_000);
    const rows: any[] = [];
    const movedAfterEnd = OLD_LIVE.map((s) => {
      const id = cand(`AC7M${s}`); const o = offerId();
      rows.push(person(id, 'OFFER'), newOffer(o, id, 'WITHDRAWN'), lock(id, null), oldOffer(id, s, { movedTo: o, legacyState: 'OFFER_SENT' }));
      return { s, id };
    });
    const movedOnly = cand('AC7MONLY');
    rows.push(person(movedOnly, 'OFFER'), oldOffer(movedOnly, 'SENT', { movedTo: 'offer-35500000-0000-4000-8000-999999999999' }));
    const live = OLD_LIVE.map((s) => { const id = cand(`AC7L${s}`); rows.push(person(id, 'OFFER'), oldOffer(id, s)); return { s, id }; });
    const draft = cand('AC7DRAFT');
    rows.push(person(draft, 'OFFER'), oldOffer(draft, 'OFFER_CREATED'));
    const t = withSecond(world(rows), false);
    for (const c of movedAfterEnd) {
      moved(`moved old row ${c.s}, new offer WITHDRAWN: move back`, t, move(C.recruiter, c.id, 'INTERVIEW', t), { id: c.id, from: 'OFFER', to: 'INTERVIEW' });
      decided(`moved old row ${c.s}, new offer WITHDRAWN: Not hired`, t, notHired(C.recruiter, c.id, t), { id: c.id, from: 'OFFER' });
    }
    moved('moved old row SENT, no new-shape rows: move back', t, move(C.recruiter, movedOnly, 'INTERVIEW', t), { id: movedOnly, from: 'OFFER', to: 'INTERVIEW' });
    decided('moved old row SENT, no new-shape rows: Not hired', t, notHired(C.recruiter, movedOnly, t), { id: movedOnly, from: 'OFFER' });
    for (const c of live) {
      refusedLive(`old row ${c.s} without moved_to: move back`, t, move(C.recruiter, c.id, 'INTERVIEW', t));
      refusedLive(`old row ${c.s} without moved_to: Not hired`, t, notHired(C.recruiter, c.id, t));
    }
    moved('old row OFFER_CREATED (today\'s draft): move back', t, move(C.recruiter, draft, 'INTERVIEW', t), { id: draft, from: 'OFFER', to: 'INTERVIEW' });
    decided('old row OFFER_CREATED (today\'s draft): Not hired', t, notHired(C.recruiter, draft, t), { id: draft, from: 'OFFER' });
  });

  // ---------------------------------------------------------------- AC-8

  test('AC-8 Reads: consistent, after the candidate, lock then the named offer then the old row; none on other moves; a read error is never "no offer"', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(8 * 60_000);
    const openC = cand('AC8OPEN'); const endedC = cand('AC8ENDED'); const namedC = cand('AC8NAMED');
    const op = withOffer(openC, 'OFFER', 'SENT');
    const en = withOffer(endedC, 'OFFER', 'WITHDRAWN', { released: true });
    const na = withOffer(namedC, 'OFFER', 'WITHDRAWN');
    const t = withSecond(world([...op.rows, ...en.rows, ...na.rows]), false);
    const saga = (id: string) => `CANDIDATE#${id} / SAGA`;
    const k = (x: { pk?: string; sk?: string }) => `${x.pk} / ${x.sk}`;
    const judgeReads = (label: string, r: Run, id: string, want: string[], optional: string[] = []) => {
      const all = readsOf(r);
      const offers = all.filter(isOfferRead);
      const got = offers.map(k).filter((x) => !optional.includes(x));
      expect.soft(got, `${label}: the offer reads are ${want.join(', ')} in that order`).toEqual(want);
      expect.soft(offers.filter((x) => !x.consistent).map(k), `${label}: every offer read is consistent`).toEqual([]);
      expect.soft(offers.filter((x) => x.op !== 'GetItem').map((x) => x.op), `${label}: each is a GetItem by key`).toEqual([]);
      const sagaAt = all.findIndex((x) => k(x) === saga(id));
      const firstOffer = all.findIndex((x) => offers.includes(x));
      expect.soft(sagaAt >= 0 && (firstOffer < 0 || sagaAt < firstOffer), `${label}: the candidate is read before any offer row`).toBe(true);
    };
    const lockOf = (id: string) => `${lockPk(A, id)} / LOCK`;
    const oldOf = (id: string) => `CANDIDATE#${id} / OFFER`;
    for (const [route, run] of [['move back', (id: string) => move(C.recruiter, id, 'INTERVIEW', t)], ['Not hired', (id: string) => notHired(C.recruiter, id, t)]] as const) {
      judgeReads(`${route}, open offer`, run(openC), openC, [lockOf(openC), `OFFER#${op.offer} / OFFER`], [oldOf(openC)]);
      judgeReads(`${route}, lock released`, run(endedC), endedC, [lockOf(endedC), oldOf(endedC)]);
      judgeReads(`${route}, lock naming a WITHDRAWN offer`, run(namedC), namedC, [lockOf(namedC), `OFFER#${na.offer} / OFFER`, oldOf(namedC)]);
    }

    // Other moves, for candidates that have an open offer (T-355.5): 200 and no offer read.
    const fw = ['APPLIED', 'SCREENING', 'INTERVIEW', 'INTERVIEWBACK', 'SCREENINGBACK'].map((tag) => ({ tag, id: cand(`AC8F${tag}`) }));
    const rows = fw.flatMap(({ tag, id }) => {
      const stage = tag.replace('BACK', '');
      const w = withOffer(id, stage, 'SENT');
      return [...w.rows, ...(stage === 'INTERVIEW' ? [iv(id, `iv-${id.slice(-6)}-0`, 'PHONE_SCREEN', 'COMPLETED'), iv(id, `iv-${id.slice(-6)}-1`, 'TECHNICAL', 'COMPLETED')] : [])];
    });
    const tf = world(rows);
    const to: Record<string, string> = { APPLIED: 'SCREENING', SCREENING: 'INTERVIEW', INTERVIEW: 'OFFER', INTERVIEWBACK: 'SCREENING', SCREENINGBACK: 'APPLIED' };
    for (const { tag, id } of fw) {
      const from = tag.replace('BACK', '');
      const r = move(C.recruiter, id, to[tag]!, tf);
      moved(`${from} to ${to[tag]} with an open offer`, tf, r, { id, from, to: to[tag]! });
      expect.soft(offerReads(r).map(k), `${from} to ${to[tag]}: no lock, offer or old row is read`).toEqual([]);
    }

    // A DynamoDB error on each offer read: a server error, never 200 or 409, nothing written (T-355.2).
    for (const [route, run] of [['move back', (id: string, x = {}) => move(C.recruiter, id, 'INTERVIEW', t, x)], ['Not hired', (id: string, x = {}) => notHired(C.recruiter, id, t, x)]] as const) {
      for (const [label, id, pk, sk] of [
        ['the lock read fails', openC, lockPk(A, openC), 'LOCK'],
        ['the offer row read fails', openC, `OFFER#${op.offer}`, 'OFFER'],
        ['the old row read fails', endedC, `CANDIDATE#${endedC}`, 'OFFER'],
      ] as const) {
        const fail = failGetOf(run(id), pk, sk);
        expect.soft(fail, `${route}, ${label}: that read is made on a clean run`).toBeTruthy();
        if (!fail) continue;
        const r = run(id, { fail });
        const status = statusOf(r);
        expect.soft(r.error !== undefined || status >= 500, `${route}, ${label}: a server error (${describe(r)})`).toBe(true);
        expect.soft(anyWrite(r).map((c: any) => c.op ?? c.service), `${route}, ${label}: nothing written`).toEqual([]);
        expect.soft(changed(t, r.tables), `${route}, ${label}: no row changed`).toEqual([]);
      }
    }
  });

  // ---------------------------------------------------------------- AC-9

  test('AC-9 Batsi: an approved MOVE_STAGE back from Offer and a NOT_HIRED for a candidate with an open new-shape offer end REFUSED OFFER_LIVE, nothing moved', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(3 * 60_000);
    const id = C10.offer;
    const o = offerId();
    const claimed = (p: Parameters<typeof proposal>[0], who: Who = 'r2') => proposal({ ...p, status: 'APPROVED', run: 'RUNNING', approvedBy: WHO[who].email });
    const payload = (actionId: string) => ({ action_id: actionId, tenant_id: A, claims: claimsOf('r2') });
    const MOVE = { id: 'act-nh355-move-0001', type: 'MOVE_STAGE', params: { candidate_id: id, to: 'INTERVIEW', reason: REASON }, candidateId: id, candidateName: NAME10.offer, expected: 'OFFER' };
    const NOT = { id: 'act-nh355-nothired-0001', type: 'NOT_HIRED', params: { candidate_id: id, reason: 'ROLE_CLOSED' }, candidateId: id, candidateName: NAME10.offer, expected: 'OFFER' };
    const withOfferRows = (t: Tables) => ({ ...t, [STATE10]: [...(t[STATE10] ?? []), newOffer(o, id, 'SENT'), lock(id, o)] });
    const stage = (t: Tables) => rowsOf10(t, STATE10).find((r) => r['PK'] === `CANDIDATE#${id}` && r['SK'] === 'SAGA');
    const historyRows = (t: Tables) => rowsOf10(t, STATE10).filter((r) => r['PK'] === `CANDIDATE#${id}` && String(r['SK']).startsWith('STAGE#'));
    for (const p of [MOVE, NOT]) {
      const t = withOfferRows(withRows([claimed(p)], tables10()));
      const r = runDirect(payload(p.id), t);
      expect.soft(r.response, `${p.type} with an open offer: REFUSED OFFER_LIVE`).toMatchObject({ run_status: 'REFUSED', error_code: 'OFFER_LIVE' });
      expect.soft([stage(r.tables)?.['currentStage'], stage(r.tables)?.['not_hired_pending']], `${p.type}: the candidate stays in Offer with no pending decision`).toEqual(['OFFER', undefined]);
      expect.soft(historyRows(r.tables), `${p.type}: no history row`).toEqual([]);
      expect.soft(r.calls.filter((c) => c.service === 'events').map((c) => c.detailType), `${p.type}: no event`).toEqual([]);
      expect.soft(rowsOf10(r.tables, PENDING).find((x) => x['actionId'] === p.id)?.['status'], `${p.type}: the proposal row is not written here`).toBe('APPROVED');
    }
    // Control: the same proposals with no offer run (so the refusals above come from the offer).
    const ran = runDirect(payload(MOVE.id), withRows([claimed(MOVE)], tables10()));
    expect.soft(ran.response?.run_status, `control: the move back with no offer runs (${JSON.stringify(ran.response)})`).toBe('RAN');
    const ranNot = runDirect(payload(NOT.id), withRows([claimed(NOT)], tables10()));
    expect.soft(ranNot.response?.run_status, `control: Not hired with no offer runs (${JSON.stringify(ranNot.response)})`).toBe('RAN');
  });

  // ---------------------------------------------------------------- AC-10

  test('AC-10 Code: both files use live-offer.mjs; none of the three imports offers.mjs; offers.mjs, offer-states.mjs and infra are not changed; no model client', async ({}, testInfo) => {
    once(testInfo.project.name);
    const dir = join(LAMBDA, 'shared', 'recruitment-actions');
    const file = (n: string) => join(dir, n);
    const LIVE = file('live-offer.mjs');
    expect(existsSync(LIVE), 'lambda/shared/recruitment-actions/live-offer.mjs exists').toBe(true);
    const imports = (text: string) => [...text.matchAll(/(?:import|export)\s[^;]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1] ?? m[2] ?? m[3]!);
    for (const n of ['move-candidate.mjs', 'record-not-hired.mjs']) {
      const list = imports(readFileSync(file(n), 'utf8'));
      expect.soft(list, `${n} imports ./live-offer.mjs`).toContain('./live-offer.mjs');
      expect.soft(list.filter((p) => /(^|\/)offers\.mjs$/.test(p)), `${n} does not import offers.mjs`).toEqual([]);
    }
    const own = imports(readFileSync(LIVE, 'utf8'));
    expect.soft(own.filter((p) => /(^|\/)offers\.mjs$/.test(p)), 'live-offer.mjs does not import offers.mjs').toEqual([]);
    expect.soft(own.filter((p) => /bedrock|anthropic|openai|ai-guard/i.test(p)), 'live-offer.mjs imports no model client').toEqual([]);

    // The shared reader does what D-355.2 names: openOfferOf(tenantId, candidateId) -> { offer_id, state } | null.
    const id = cand('AC10');
    const w = withOffer(id, 'OFFER', 'SENT');
    const r = runModule([{ fn: 'openOfferOf', args: [A, id] }, { fn: 'openOfferOf', args: [B, id] }, { fn: 'openOfferOf', args: [A, cand('AC10NONE')] }], { module: LIVE, tables: world(w.rows), env: { STATE_TABLE_NAME: TABLE.state } });
    expect.soft(r.exports, 'live-offer.mjs exports openOfferOf').toContain('openOfferOf');
    expect.soft(r.results[0]?.value, 'openOfferOf(A, candidate with a SENT offer) names the offer and its state').toMatchObject({ offer_id: w.offer, state: 'SENT' });
    expect.soft([r.results[1]?.ok, r.results[1]?.value ?? null], 'openOfferOf(B, the same candidate id) is null').toEqual([true, null]);
    expect.soft([r.results[2]?.ok, r.results[2]?.value ?? null], 'openOfferOf(A, a candidate with no offer) is null').toEqual([true, null]);

    // A change that carries this card's tests (T-355.6).
    const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8' }).trim();
    let base = '';
    for (const ref of ['origin/develop', 'develop']) { try { base = git('merge-base', 'HEAD', ref); break; } catch { /* next */ } }
    if (!base && process.env['GITHUB_ACTIONS'] === 'true') {
      try { git('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { git('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? git('rev-parse', 'HEAD')); }
      try { base = git('rev-parse', 'HEAD^1'); } catch { /* stays empty */ }
    }
    expect(base, 'develop is known (git merge-base HEAD origin/develop)').not.toBe('');
    const changedFiles = git('diff', '--name-only', '--no-renames', base, 'HEAD', '--', '.').split('\n').filter(Boolean);
    const OWN = /^pepla-web\/e2e\/acceptance\/(nh-355\.spec\.ts|cards\/nh-355\.md|support\/nh-355\/)/;
    if (changedFiles.some((f) => OWN.test(f))) {
      const held = ['lambda/shared/recruitment-actions/offers.mjs', 'lambda/shared/offer-states.mjs'];
      expect.soft(changedFiles.filter((f) => held.includes(f) || /^(infra|talent-flow-infra)\//.test(f)), 'offers.mjs, offer-states.mjs, infra/ and talent-flow-infra/ are not changed').toEqual([]);
      const added = changedFiles.filter((f) => /\.(m?js|cjs|ts|py)$/.test(f) && !OWN.test(f)).flatMap((f) => git('diff', '-U0', base, 'HEAD', '--', f).split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')));
      expect.soft(added.filter((l) => /bedrock|anthropic|openai|client-bedrock|InvokeModel|Converse/i.test(l)), 'no added line names a model client').toEqual([]);
    }
  });
});
