import { createHash } from 'node:crypto';
import { ON_DEV, expect, test } from './support/fixtures';
import {
  A, BOOKER, CAND, H, K4, MANY, NOW, P, SECRET, SUB, TABLE, TEST_TO, W, av, book, byTemplate, emailsOf, guardRows, ivRow, linkRows, logsOf, mailLogs, plain,
  postmarkOf, rowsOf, send, skips, withPanel, withRows, world, type Run, type Tables,
} from './support/int-04/world';
import { act41, guestVote41, makeLink } from './support/int-04.1/world';

/**
 * NH-287 (INT-04.1) INT-04 leftovers: interview emails safe before real sending. Spec: onboarding-cards/specs/NH-287.md (6 Dec 2026,
 * spec check passed; decisions D-287.1 to D-287.5). Red tier. Child lock on top of acceptance-lock/int-04.
 *
 * Lambda tests only: the real scheduleInterview, sendTalentFlowNotification, submitVoteByToken and generateScoringLink run in a fresh
 * Node process each, against REC-14's fake AWS, with INT-04's preloads plus ./support/int-04.1/hooks.mjs (test support only). The
 * producer runs at INT-01's fixed clock NOW (2026-11-23 12:00 UTC); a guest vote runs at the time each test gives.
 *
 * Pinned choices (the tests-for-review file has the long form):
 *  - T41-1 AC-1 (c): the failure is a TypeError raised inside mailAfter's own mailBase run, after the write: once the reschedule's
 *          transaction has been applied, the store hands back the interview-types setting with `types` as a text (hooks.mjs
 *          INT041_BREAK_TYPES_AFTER_WRITE). The pre-write steps see good settings. The test also proves the order form: after the
 *          write, the first AWS call of the run is the E4G's SendMessage.
 *  - T41-2 AC-1 (b): every AdminGetUser answers after 5 s (INT-04's INT04_SLOW_MS) and the interview has 10 panel members, so the
 *          12 s budget runs out while the panel is looked up (INT-04 T-4 explains why the spec's own numbers are too small).
 *  - T41-3 AC-3 (c): the spec says "G kept through two reschedules (the second keeps everyone and clears removed_guest_link_hash)".
 *          Two cases are tested: (c1) G kept through two reschedules, so the link changes twice (only the latest votes), and (c2) G
 *          removed and then a reschedule that keeps everyone, which clears removed_guest_link_hash. (c2) is the one that fails today
 *          and catches a build that adds only `removed_guest_link_hash <> :h` (bar line 3).
 *  - T41-4 AC-4: the clock moves forward between open()'s reads and the write: at the first SAGA read (hooks.mjs INT041_STEP_MS),
 *          which comes after open() has checked the link's ttl and before the vote takes its write time.
 *  - T41-5 AC-5: the branch diff ("only these three Lambda files and their Jest files") cannot be locked without pinning develop's
 *          history (standing line 14), so the build review checks it. The test checks what can be seen from a run: the log lines keep
 *          their fields and the only new code is CANDIDATE_REFUSED.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

// ---------------------------------------------------------------- shared helpers

const AT1 = '2026-12-03T07:30:00.000Z';
const AT2 = '2026-12-10T12:15:00.000Z';
const AT3 = '2026-12-17T08:00:00.000Z';
const AT_OW = '2026-11-25T08:00:00.000Z'; // an old-way interview, inside the 7 days of a link made at NOW
const AT_OW2 = '2026-11-25T10:00:00.000Z';
const V_OW = '2026-11-26T08:00:00.000Z'; // a vote time after AT_OW and AT_OW2, before NOW + 7 days
const after = (iso: string) => new Date(Date.parse(iso) + 3_600_000).toISOString();
const plus7 = (iso: string) => new Date(Date.parse(iso) + 7 * 86_400_000).toISOString();
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const statusOf = (r: Run) => r.response?.statusCode as number | undefined;
const bodyOf = (r: Run) => { try { return JSON.parse(r.response?.body ?? 'null'); } catch { return r.response?.body; } };
const say = (r: Run) => `${statusOf(r)} ${JSON.stringify(bodyOf(r)).slice(0, 200)}${r.error ? ` threw ${r.error.name}: ${r.error.message.slice(0, 200)}` : ''}`;
const ok = (r: Run, code: number, label: string) => { expect(statusOf(r), `${label}: ${say(r)}`).toBe(code); return bodyOf(r); };
const tokenOf = (m: any) => /\/score#token=([A-Za-z0-9_-]+)/.exec(String(m?.text ?? ''))?.[1];
const G = (n: number) => `int041guest${String(n).padStart(4, '0')}`.padEnd(43, 'Qz7w');
const RES = (o: Record<string, unknown>) => ({ action: 'reschedule', ...o });
const VOTE = { scores: { technical: 4 }, rating: 'YES' };
const EXPIRED = { error: 'Scoring link has expired' };

/** A raw interview row of company A (new way unless sequence is null), and its link row when a raw guest token is given (as INT-04's). */
function seedIv(t: Tables, o: { cand?: string; id: string; at?: string; panel?: string[]; guest?: string; sequence?: number | null }): Tables {
  const cand = o.cand ?? K4.two;
  const at = o.at ?? AT1;
  const panel = o.panel ?? [P.p1, P.p2];
  const row: Record<string, any> = {
    PK: `CANDIDATE#${cand}`, SK: `INTERVIEW#${o.id}`, interviewId: o.id, candidateId: cand, tenant_id: A, tenantId: A, interviewType: 'TECHNICAL',
    scheduledAt: at, panelMemberIds: panel, votesRequired: panel.length, votesSubmitted: 0, status: 'SCHEDULED', createdAt: H(-48),
    criteria_snapshot: [{ key: 'technical', label: 'Technical' }], PANEL_FEEDBACK_PENDING_COUNT: panel.length,
  };
  if (o.sequence !== null) Object.assign(row, { sequence: o.sequence ?? 1, length_minutes: 60, where: 'IN_PERSON', place: SECRET.place, booked_by: SUB.recA, booked_at: H(-48) });
  if (o.guest) row['guest_link_hash'] = sha(o.guest);
  const rows = [av(row)];
  if (o.guest) {
    const h = sha(o.guest);
    rows.push(av({ PK: `SCORING_LINK#${h}`, SK: 'META', token_hash: h, interview_id: o.id, candidate_id: cand, guest_email: SECRET.guest, expires_at: plus7(at), used_at: null, tenant_id: A, created_by: SUB.recA, created_at: H(-48), ttl: Math.floor(Date.parse(plus7(at)) / 1000) }));
  }
  return withRows(t, rows);
}

/** The run's calls after the transaction that wrote this interview (empty when there was none). */
function afterWrite(r: Run, iv: string): any[] {
  const i = r.calls.map((c: any, n) => (c.service === 'dynamodb' && c.op === 'TransactWriteItems' && (c.input?.TransactItems ?? []).some((x: any) => x.Update?.Key?.SK?.S === `INTERVIEW#${iv}`) ? n : -1)).filter((n) => n >= 0).pop();
  return i === undefined ? [] : r.calls.slice(i + 1);
}
const templateOf = (c: any) => {
  if (!c) return 'none';
  const b = c.service === 'sqs' ? c.body : (() => { try { return JSON.parse(c.input?.MessageBody); } catch { return undefined; } })();
  return `${c.service} ${c.op}${b?.template ? ` ${b.template}` : ''}`;
};
const AWS_SERVICES = (c: any) => !['log', 'int04', 'int041'].includes(c.service);

/** The state table as sorted text, to compare before and after a run. */
const stateOf = (t: Tables) => rowsOf(t, TABLE.state).map((x) => JSON.stringify(x)).sort();
/** A copy where the link row of this raw token has a new expires_at. */
function withLinkExpiry(t: Tables, raw: string, expires: string): Tables {
  const out = structuredClone(t);
  out[TABLE.state] = (out[TABLE.state] ?? []).map((r) => {
    const p = plain(r);
    return p['PK'] === `SCORING_LINK#${sha(raw)}` ? av({ ...p, expires_at: expires }) : r;
  });
  return out;
}
const votesOn = (t: Tables, cand: string, iv: string) => rowsOf(t, TABLE.state).filter((x) => x['PK'] === `CANDIDATE#${cand}` && String(x['SK']).startsWith('VOTE#') && x['interviewId'] === iv);

/** A refused vote: the one expired answer and not one row changed (no vote, guard or counter row; the link not used). */
function refusedVote(t: Tables, r: Run, label: string) {
  expect.soft([statusOf(r), bodyOf(r)], `${label}: the expired answer (got ${say(r)})`).toEqual([410, EXPIRED]);
  expect.soft(stateOf(r.tables), `${label}: nothing written`).toEqual(stateOf(t));
}
/** A vote that is saved: 200, one vote row on the interview, by this link's guest. */
function savedVote(t: Tables, r: Run, raw: string, cand: string, iv: string, label: string) {
  expect.soft([statusOf(r), bodyOf(r)], `${label}: saved (got ${say(r)})`).toEqual([200, { saved: true }]);
  expect.soft(votesOn(r.tables, cand, iv).map((v) => v['voterId']), `${label}: one vote, by this link's guest`).toEqual([...votesOn(t, cand, iv).map((v) => v['voterId']), `GUEST#${sha(raw).slice(0, 16)}`]);
}

test.describe('INT-04.1 Interview emails safe before real sending (NH-287)', () => {
  // ---------------------------------------------------------------- AC-1

  test('AC-1 Kept guest first, past the budget: the E4G is the first message queued after the write, once; it survives a slow panel lookup, a failure in the rest of the email step and one failed queue send; the answer stays 200', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(180_000);
    const iv = 'iv-int041-kept';
    const saved = (r: Run, label: string) => {
      ok(r, 200, label);
      const row = ivRow(r.tables, K4.two, iv);
      expect.soft([row?.['sequence'], row?.['scheduledAt']], `${label}: the reschedule is saved (sequence 2, the new time)`).toEqual([2, AT2]);
    };

    // (a) A reschedule that keeps the guest, interview_emails ON: exactly one E4G, and it is the first message sent after the write.
    const t = seedIv(world(), { id: iv, guest: G(1) });
    const r = act41(W.recruiter, K4.two, iv, RES({ at: AT2 }), t);
    saved(r, '(a)');
    expect.soft(byTemplate(r, 'E4G').length, '(a) exactly one E4G queued').toBe(1);
    expect.soft(emailsOf(r).map((m) => m.template).sort(), '(a) and the panel\'s E4P').toEqual(['E4G', 'E4P', 'E4P']);
    const rest = afterWrite(r, iv);
    expect(rest.length, '(a) the reschedule\'s transaction was found in the run').toBeGreaterThan(0);
    expect.soft(templateOf(rest.find((c: any) => c.service === 'sqs')), '(a) the first SendMessage after the write is the E4G').toBe('sqs SendMessage E4G');
    // (c, order form) Nothing is asked of AWS between the write and the E4G: no lookup, no settings read, no other send.
    expect.soft(templateOf(rest.find(AWS_SERVICES)), '(c) the first AWS call after the write is the E4G\'s SendMessage').toBe('sqs SendMessage E4G');

    // (e) The E4G's link is the new link; the old one stops at the moment the reschedule was saved.
    const fresh = tokenOf(byTemplate(r, 'E4G')[0]);
    expect.soft(!!fresh && fresh !== G(1), '(e) the E4G holds a new link').toBe(true);
    expect.soft(ivRow(r.tables, K4.two, iv)?.['guest_link_hash'], '(e) its hash is the interview\'s guest_link_hash after the write').toBe(fresh ? sha(fresh) : 'no token');
    expect.soft(linkRows(r.tables, K4.two).find((l) => l['token_hash'] === sha(G(1)))?.['expires_at'], '(e) the old link\'s expires_at is the moment of the reschedule, not the new interview time').toBe(NOW);
    const logs = logsOf(r).join('\n');
    expect.soft([logs.includes(G(1)), !!fresh && logs.includes(fresh)], '(e) neither link token is in a log line').toEqual([false, false]);

    // (b) Slow lookups: every AdminGetUser takes 5 s and the panel has 10 people, so the 12 s budget runs out during the panel lookup.
    const ten = MANY.slice(0, 10);
    const tb = seedIv(world(), { id: iv, guest: G(2), panel: ten });
    const rb = act41(W.recruiter, K4.two, iv, RES({ at: AT2 }), tb, { slowMs: 5000 });
    saved(rb, '(b)');
    const sb = skips(rb);
    expect.soft(byTemplate(rb, 'E4G').length, `(b) the E4G is still queued, once (skips ${JSON.stringify(sb)})`).toBe(1);
    expect.soft(sb['NOT_QUEUED'] ?? 0, '(b) the budget did run out: some panel emails are NOT_QUEUED').toBeGreaterThan(0);
    expect.soft(byTemplate(rb, 'E4P').length + (sb['NOT_QUEUED'] ?? 0), '(b) each of the 10 panel members is queued or logged NOT_QUEUED (the E4G is neither)').toBe(10);

    // (b, budget spent before the write) Each AdminGetUser takes 13 s, so the 12 s budget is already used up by the kept guest's own
    // pre-write lookup: the E4G is still queued; it is not judged by the budget.
    const tb2 = seedIv(world(), { id: iv, guest: G(5) });
    const rb2 = act41(W.recruiter, K4.two, iv, RES({ at: AT2 }), tb2, { slowMs: 13_000 });
    saved(rb2, '(b) budget spent before the write');
    expect.soft(byTemplate(rb2, 'E4G').length, `(b) budget spent before the write: the E4G is still queued, once (skips ${JSON.stringify(skips(rb2))})`).toBe(1);

    // (c) A failure raised in mailAfter's own mailBase run, after the write (T41-1): the E4G is still queued.
    const tc = seedIv(world(), { id: iv, guest: G(3) });
    const rc = act41(W.recruiter, K4.two, iv, RES({ at: AT2 }), tc, { env: { INT041_BREAK_TYPES_AFTER_WRITE: '1' } });
    saved(rc, '(c)');
    expect(rc.calls.some((c: any) => c.service === 'int041' && c.op === 'types-broken'), '(c) the stand-in did hand back the broken setting after the write').toBe(true);
    expect.soft(byTemplate(rc, 'E4G').length, `(c) the E4G is still queued, once (skips ${JSON.stringify(skips(rc))})`).toBe(1);
    expect.soft(ivRow(rc.tables, K4.two, iv)?.['guest_link_hash'], '(c) and it holds the interview\'s new link').toBe(sha(tokenOf(byTemplate(rc, 'E4G')[0]) ?? 'none'));

    // (d) The queue send fails once: the second try sends it. It fails twice: NOT_QUEUED, and the answer is still 200, saved.
    const td = seedIv(world(), { id: iv, guest: G(4) });
    const d1 = act41(W.recruiter, K4.two, iv, RES({ at: AT2 }), td, { env: { INT041_SQS_FAIL_E4G: '1' } });
    saved(d1, '(d) one failure');
    expect.soft([d1.calls.filter((c: any) => c.service === 'int041' && c.op === 'SendMessageRefused').length, byTemplate(d1, 'E4G').length], '(d) one failure: one refused try, then the E4G is queued once').toEqual([1, 1]);
    expect.soft(templateOf(afterWrite(d1, iv).find(AWS_SERVICES)), '(d) one failure: still the first thing after the write').toBe('sqs SendMessage E4G');
    const d2 = act41(W.recruiter, K4.two, iv, RES({ at: AT2 }), td, { env: { INT041_SQS_FAIL_E4G: '2' } });
    saved(d2, '(d) two failures');
    expect.soft([d2.calls.filter((c: any) => c.service === 'int041' && c.op === 'SendMessageRefused').length, byTemplate(d2, 'E4G').length], '(d) two failures: two tries, no E4G queued').toEqual([2, 0]);
    expect.soft(skips(d2)['NOT_QUEUED'] ?? 0, '(d) two failures: logged NOT_QUEUED').toBeGreaterThanOrEqual(1);
    expect.soft(byTemplate(d2, 'E4P').length, '(d) two failures: the panel emails still go').toBe(2);
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 The sender refuses E3, E4C and E5C in REAL mode (no Postmark call, no guard row, the record does not fail, one CANDIDATE_REFUSED line); TEST_ADDRESS still sends them to the test address; every other template still goes to the person in REAL mode', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(120_000);
    // Real messages for all eleven templates: book (E1, E2, E3), reschedule (E4P, E1, E6P, E4G, E4C), replace the guest (E6G, E2, E4P), cancel (E5P, E5G, E5C).
    const t = withPanel(world(), { candidate_interview_emails: 'ON' });
    const r1 = book(W.recruiter, K4.book, { type: 'TECHNICAL', at: AT1, length_minutes: 75, where: 'IN_PERSON', place: SECRET.place, panel: [P.p1, P.p2], guest_email: SECRET.guest }, t);
    const iv = String(ok(r1, 201, 'the booking')?.interview_id);
    const r2 = act41(W.recruiter, K4.book, iv, RES({ at: AT2, place: SECRET.place2, panel: [P.p1, P.p3] }), r1.tables);
    ok(r2, 200, 'the reschedule');
    const r3 = act41(W.recruiter, K4.book, iv, RES({ guest_email: SECRET.guest2 }), r2.tables);
    ok(r3, 200, 'the guest replaced');
    const r4 = act41(W.recruiter, K4.book, iv, { action: 'cancel', reason: 'CANDIDATE_ASKED' }, r3.tables);
    ok(r4, 200, 'the cancel');
    const first = new Map<string, any>();
    for (const m of [r1, r2, r3, r4].flatMap((r) => emailsOf(r))) if (!first.has(m.template)) first.set(m.template, m);
    expect([...first.keys()].sort(), 'a message of each of the eleven templates').toEqual(['E1', 'E2', 'E3', 'E4C', 'E4G', 'E4P', 'E5C', 'E5G', 'E5P', 'E6G', 'E6P']);

    const fails = (s: Run) => ((s.response?.batchItemFailures ?? []) as any[]).length;
    for (const tpl of ['E3', 'E4C', 'E5C']) {
      const m = first.get(tpl);
      // REAL: refused before the guard row is claimed.
      const s = send([m], t, { env: { INTERVIEW_EMAIL_MODE: 'REAL' } });
      expect.soft([postmarkOf(s).length, guardRows(s.tables).length, fails(s)], `${tpl} REAL: no Postmark call, no guard row, the record does not fail (${s.error?.message ?? ''})`).toEqual([0, 0, 0]);
      const lines = logsOf(s).filter((l) => l.includes('CANDIDATE_REFUSED'));
      expect.soft(lines.length, `${tpl} REAL: one CANDIDATE_REFUSED line`).toBe(1);
      let j: any;
      try { j = JSON.parse(String(lines[0]).slice(String(lines[0]).indexOf('{'))); } catch { j = lines[0]; }
      expect.soft(j, `${tpl} REAL: the line is { outcome, email_id, template } only`).toEqual({ outcome: 'CANDIDATE_REFUSED', email_id: m.email_id, template: tpl });
      const all = logsOf(s).join('\n');
      for (const [what, v] of [['the address', m.recipientEmail], ['the booker\'s address', BOOKER.email], ['the first name', CAND.first], ['the last name', CAND.last], ['the subject', m.subject]] as [string, string][]) {
        expect.soft(all.includes(v), `${tpl} REAL: no log line holds ${what}`).toBe(false);
      }
      // TEST_ADDRESS: as today, once to the test address, ReplyTo the booker.
      const ta = send([m], t);
      const pm = postmarkOf(ta);
      expect.soft([pm.map((c: any) => c.op), (pm[0] as any)?.message?.To, (pm[0] as any)?.message?.ReplyTo, guardRows(ta.tables)[0]?.['recipient']], `${tpl} TEST_ADDRESS: one send to the test address, ReplyTo the booker`).toEqual([['sendEmail'], TEST_TO, BOOKER.email, 'TEST_ADDRESS']);
    }
    for (const tpl of ['E1', 'E2', 'E4P', 'E4G', 'E5P', 'E5G', 'E6P', 'E6G']) {
      const m = first.get(tpl);
      const s = send([m], t, { env: { INTERVIEW_EMAIL_MODE: 'REAL' } });
      expect.soft([postmarkOf(s).map((c: any) => c.op), (postmarkOf(s)[0] as any)?.message?.To, guardRows(s.tables)[0]?.['recipient'], fails(s)], `${tpl} REAL: still sent once to the person`).toEqual([['sendEmail'], m.recipientEmail, 'REAL', 0]);
    }
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 A hashed link votes only on the new-way interview that names it: a removed, replaced or superseded guest link is refused even with its expiry reset; an old-way interview\'s link votes until a reschedule makes it new-way', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(180_000);

    // (a) G booked, then a reschedule removes G (no new guest).
    const ia = 'iv-int041-removed';
    const ra = act41(W.recruiter, K4.two, ia, RES({ guest_email: null }), seedIv(world(), { id: ia, guest: G(10) }));
    ok(ra, 200, '(a) the guest removed');
    expect.soft([ivRow(ra.tables, K4.two, ia)?.['guest_link_hash'], ivRow(ra.tables, K4.two, ia)?.['removed_guest_link_hash']], '(a) the interview names no guest link; removed_guest_link_hash is G\'s').toEqual([undefined, sha(G(10))]);
    refusedVote(ra.tables, guestVote41(G(10), VOTE, ra.tables, { now: after(AT1) }), '(a) G\'s old link');
    const raReset = withLinkExpiry(ra.tables, G(10), plus7(AT1));
    refusedVote(raReset, guestVote41(G(10), VOTE, raReset, { now: after(AT1) }), '(a) G\'s old link with its expires_at reset to the future');

    // (b) G replaced by G2.
    const ib = 'iv-int041-replaced';
    const rb = act41(W.recruiter, K4.two, ib, RES({ guest_email: SECRET.guest2 }), seedIv(world(), { id: ib, guest: G(11) }));
    ok(rb, 200, '(b) the guest replaced');
    const g2 = tokenOf(byTemplate(rb, 'E2')[0]) ?? 'no-e2-token-int041-aaaaaaaaaaaaaa';
    const rbReset = withLinkExpiry(rb.tables, G(11), plus7(AT1));
    refusedVote(rbReset, guestVote41(G(11), VOTE, rbReset, { now: after(AT1) }), '(b) G\'s old link with its expiry reset');
    savedVote(rb.tables, guestVote41(g2, VOTE, rb.tables, { now: after(AT1) }), g2, K4.two, ib, '(b) G2\'s link');

    // (c1) G kept through two reschedules: the link changes each time; only the latest votes (T41-3).
    const ic = 'iv-int041-kept-twice';
    const k1 = act41(W.recruiter, K4.two, ic, RES({ at: AT2 }), seedIv(world(), { id: ic, guest: G(12) }));
    ok(k1, 200, '(c1) the first reschedule');
    const l2 = tokenOf(byTemplate(k1, 'E4G')[0]) ?? 'no-e4g-token-int041-aaaaaaaaaaaaa1';
    const k2 = act41(W.recruiter, K4.two, ic, RES({ at: AT3 }), k1.tables);
    ok(k2, 200, '(c1) the second reschedule');
    const l3 = tokenOf(byTemplate(k2, 'E4G')[0]) ?? 'no-e4g-token-int041-aaaaaaaaaaaaa2';
    for (const [label, raw] of [['the first link', G(12)], ['the second link', l2]] as [string, string][]) {
      const tt = withLinkExpiry(k2.tables, raw, plus7(AT3));
      refusedVote(tt, guestVote41(raw, VOTE, tt, { now: after(AT3) }), `(c1) ${label}, expiry reset`);
    }
    savedVote(k2.tables, guestVote41(l3, VOTE, k2.tables, { now: after(AT3) }), l3, K4.two, ic, '(c1) the current link');

    // (c2) G removed, then a reschedule that keeps everyone (it clears removed_guest_link_hash): G's link, expiry reset, is refused.
    const id2 = 'iv-int041-removed-then-moved';
    const m1 = act41(W.recruiter, K4.two, id2, RES({ guest_email: null }), seedIv(world(), { id: id2, guest: G(13) }));
    ok(m1, 200, '(c2) the guest removed');
    const m2 = act41(W.recruiter, K4.two, id2, RES({ at: AT2 }), m1.tables);
    ok(m2, 200, '(c2) the reschedule that keeps everyone');
    expect.soft([ivRow(m2.tables, K4.two, id2)?.['guest_link_hash'], ivRow(m2.tables, K4.two, id2)?.['removed_guest_link_hash']], '(c2) the interview names no guest link and no removed one').toEqual([undefined, undefined]);
    const m2Reset = withLinkExpiry(m2.tables, G(13), plus7(AT2));
    refusedVote(m2Reset, guestVote41(G(13), VOTE, m2Reset, { now: after(AT2) }), '(c2) G\'s link, expiry reset');

    // (d) An old-way interview (no sequence) with a hashed link made by generateScoringLink still votes as today.
    const io = 'iv-int041-old-way';
    const ow = seedIv(world(), { id: io, at: AT_OW, sequence: null });
    const lk = makeLink(W.recruiter, K4.two, { interview_id: io, guest_email: SECRET.guest }, ow);
    const raw = String(ok(lk, 201, '(d) the generateScoringLink link')?.token);
    savedVote(lk.tables, guestVote41(raw, VOTE, lk.tables, { now: V_OW }), raw, K4.two, io, '(d) the old-way interview\'s link');

    // (e) The same interview after a reschedule that keeps everyone (it becomes new-way, sequence 1, no guest_link_hash): refused (D-287.5).
    const re = act41(W.recruiter, K4.two, io, RES({ at: AT_OW2 }), lk.tables);
    ok(re, 200, '(e) the reschedule');
    expect.soft([ivRow(re.tables, K4.two, io)?.['sequence'], ivRow(re.tables, K4.two, io)?.['guest_link_hash']], '(e) now new-way (sequence 1), naming no guest link').toEqual([1, undefined]);
    refusedVote(re.tables, guestVote41(raw, VOTE, re.tables, { now: V_OW }), '(e) the generateScoringLink link after the reschedule');
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 An old-format link checks its ttl in the write: through a name placeholder, against now in whole seconds; a link alive at the read but expired at the write is refused and writes nothing; a live one votes once', async ({}, testInfo) => {
    once(testInfo.project.name);
    const io = 'iv-int041-legacy';
    const TOK = 'int041LegacyLinkTokenAAAAAAAAAAAAAAA';
    const vs = Math.floor(Date.parse(V_OW) / 1000);
    const legacy = (ttl: number) => av({ PK: `SCORING_LINK#${TOK}`, SK: 'META', token: TOK, candidateId: K4.two, tenant_id: A, panelMemberId: P.p2, interviewId: io, used: false, createdAt: H(-30), ttl });
    const base = (ttl: number) => withRows(seedIv(world(), { id: io, at: AT_OW, sequence: null }), [legacy(ttl)]);
    /** The legacy link's own Update in the run's (last) vote transaction. */
    const useOf = (r: Run) => {
      const tx = r.calls.filter((c: any) => c.service === 'dynamodb' && c.op === 'TransactWriteItems');
      return (tx[0] as any)?.input?.TransactItems?.find((x: any) => x.Update?.Key?.PK?.S === `SCORING_LINK#${TOK}`)?.Update;
    };
    /** The value the expression compares ttl against with ">" (through a placeholder), or a reason it has none. */
    const ttlCheck = (u: any): string => {
      const expr = String(u?.ConditionExpression ?? '');
      const names = (u?.ExpressionAttributeNames ?? {}) as Record<string, string>;
      if (/\bttl\b/i.test(expr.replace(/[#:][A-Za-z0-9_]+/g, ''))) return 'a bare ttl word in the expression';
      for (const [ph, name] of Object.entries(names)) {
        if (name !== 'ttl') continue;
        const m = new RegExp(`${ph.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*>(?!=)\\s*(:[A-Za-z0-9_]+)`).exec(expr);
        if (m) return String(u?.ExpressionAttributeValues?.[m[1]!]?.N ?? 'not a number');
      }
      return `no "<placeholder for ttl> > :value" in ${expr}`;
    };

    // A live legacy link votes once, and its use checks ttl > now (whole seconds) through a placeholder.
    const live = base(vs + 3600);
    const r = guestVote41(TOK, VOTE, live, { now: V_OW });
    expect.soft([statusOf(r), bodyOf(r)], `a live legacy link votes (got ${say(r)})`).toEqual([200, { saved: true }]);
    expect.soft(rowsOf(r.tables, TABLE.state).find((x) => x['PK'] === `SCORING_LINK#${TOK}`)?.['used'], 'and is then used').toBe(true);
    expect.soft(votesOn(r.tables, K4.two, io).length, 'one vote').toBe(1);
    expect.soft(ttlCheck(useOf(r)), 'the use checks ttl > now in whole seconds, through a name placeholder').toBe(String(vs));

    // Alive at the read, expired at the write (T41-4: the clock moves at the SAGA read, after open() checked the link).
    for (const [stepMs, label] of [[2000, 'ttl one second in the past at the write'], [1500, 'ttl the same second as the write']] as [number, string][]) {
      const t = base(vs + 1);
      const x = guestVote41(TOK, VOTE, t, { now: V_OW, env: { INT041_STEP_MS: String(stepMs) } });
      expect(x.calls.some((c: any) => c.service === 'int041' && c.op === 'clock-step'), `${label}: the clock did move between the read and the write`).toBe(true);
      refusedVote(t, x, label);
      expect.soft(ttlCheck(useOf(x)), `${label}: the write was tried with now at the moved time, in seconds`).toBe(String(Math.floor((Date.parse(V_OW) + stepMs) / 1000)));
    }
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 Nothing else moves: the producer\'s log line keeps { event, queued, skipped } with known codes; every sender log line keeps { outcome, email_id, template, error? } and CANDIDATE_REFUSED is the only new outcome', async ({}, testInfo) => {
    once(testInfo.project.name);
    const iv = 'iv-int041-quiet';
    const SKIP_CODES = /^(EMAILS_OFF|OLD_INTERVIEW|SETTING_MISSING|NO_CANDIDATE_NAME|NO_ROLE|NOT_QUEUED|NO_BOOKER|NO_COMPANY_NAME|PERSON_NOT_FOUND|CANDIDATE_EMAILS_OFF|INVITE_[A-Z_]+)$/;
    const t = withPanel(seedIv(world(), { id: iv, guest: G(20) }), { candidate_interview_emails: 'ON' });
    const r = act41(W.recruiter, K4.two, iv, RES({ at: AT2, panel: [P.p1, P.p3] }), t);
    ok(r, 200, 'the reschedule');
    const lines = mailLogs(r);
    expect.soft(lines.length, 'one interview_emails line').toBe(1);
    for (const j of lines) {
      expect.soft(Object.keys(j).sort(), 'its fields are event, queued and skipped').toEqual(['event', 'queued', 'skipped']);
      expect.soft(Object.keys(j.skipped ?? {}).filter((k) => !SKIP_CODES.test(k)), 'no new skip code').toEqual([]);
    }
    const msgs = emailsOf(r);
    expect.soft(msgs.map((m) => m.template).sort(), 'E4P, E1, E6P, E4G and E4C queued').toEqual(['E1', 'E4C', 'E4G', 'E4P', 'E6P']);
    const outcomes: string[] = [];
    for (const mode of ['TEST_ADDRESS', 'REAL']) {
      const s = send(msgs, t, { env: { INTERVIEW_EMAIL_MODE: mode } });
      for (const l of logsOf(s)) {
        const i = l.indexOf('{');
        let j: any;
        try { j = JSON.parse(l.slice(i)); } catch { continue; }
        if (!j || typeof j !== 'object' || !('outcome' in j)) continue;
        outcomes.push(`${mode} ${j.template} ${j.outcome}`);
        expect.soft(Object.keys(j).filter((k) => !['outcome', 'email_id', 'template', 'error'].includes(k)), `${mode} ${j.template}: no new log field`).toEqual([]);
      }
    }
    expect.soft(outcomes.map((o) => o.split(' ')[2]).filter((o) => !/^(SENT|ALREADY_SENT|BAD_MESSAGE|SETTINGS_BAD|SEND_FAILED|SEND_UNKNOWN|CANDIDATE_REFUSED)$/.test(String(o))), `only known outcomes (${outcomes.join(', ')})`).toEqual([]);
  });
});
