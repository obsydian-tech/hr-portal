import { createHash } from 'node:crypto';
import { ON_DEV, expect, test } from './support/fixtures';
import {
  A, B, H, NOW, P, ROUTE, SUB, TABLE, TENANTS, W, av, call, guestRead, guestVote, makeLink, rowsOf, withRows, type Run, type Tables,
} from './support/int-01/world';
import { fires, withHooks } from './support/int-01f/world';
import { K4, SECRET, act, world } from './support/int-04/world';
import { OLD_LINK_MINT, OLD_ROUTE, isOldLinkMint } from './support/int-04.2/old-links';
import { av as av5 } from './support/ten-03/world';
import { ID, POOL_GROUPS, ask, tables as tables5, type Caller as Caller5 } from './support/ten-05/world';

/**
 * NH-350 (INT-04.2) Old-format panel links work only for their own interview, and no new ones are made. Spec:
 * onboarding-cards/specs/NH-350.md (6 Dec 2026, spec check round 1 passed with notes A to D; decisions D-350.1 to D-350.5). Amber.
 * Child lock int-04.2 on top of int-04 and int-04.1; it also moves lines in the rec-01, mod-01, ten-03, int-03 and ten-04.2 locks
 * (support/int-04.2/old-links.ts names the change once).
 *
 * Lambda tests only, no screen: the real submitVoteByToken (rec07.mjs, both public routes), generateScoringLink, scheduleInterview and
 * getPanelMembers run in a fresh Node process each against REC-14's fake AWS (INT-01's and INT-04's worlds, INT-01.F's hooks), and
 * getPanelMembers against TEN-05's fake AWS (as ten-04.2 AC-4). Company A owns candidate K4.two; company B owns K4.bee. Nothing calls AWS
 * or any AI.
 *
 * An old-format link is the row today's panel-member path writes: PK SCORING_LINK#<raw token>, SK META, the raw token in `token`, no
 * token_hash, a 7-day ttl in seconds. A new-way interview is one with a `sequence` (booked or rescheduled through INT-01).
 *
 * Pinned choices (the tests-for-review file has the long form):
 *  - T42-1 AC-1 (c): the race uses INT-01.F's hooks (support/int-01f/hooks.mjs, unchanged): just before the vote's transaction reaches
 *          the fake, (c1) the interview row is changed directly to sequence 1 (its time kept), or (c2) a real reschedule runs. The vote's
 *          first transaction is then cancelled by its own sequence condition and the one retry must give the expired answer.
 *  - T42-2 AC-3: the 400s for a missing panelMemberEmail, Name or Role are not pinned against the 410 (spec check note D): every body
 *          here is complete, as the old locks' bodies are.
 *  - T42-3 AC-6: the branch diff (only three Lambda files and their Jest files; submitVoteByToken/index.js, openapi.yaml, Terraform,
 *          seed untouched; the permission check's "functions read:" line) cannot be locked without pinning develop's files (standing
 *          line 14), so the build review checks it. The test checks what a run shows: the answers and log lines these routes give are
 *          today's, and OLD_ROUTE is the only answer code added on them.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

// ---------------------------------------------------------------- shared helpers

const AT_OW = '2026-11-25T08:00:00.000Z'; // the interview's time, two days after NOW
const AT_OW2 = '2026-11-25T10:00:00.000Z'; // a reschedule's new time
const AT_LATE = '2026-12-17T08:00:00.000Z'; // a reschedule's time after the vote
const V_OW = '2026-11-26T08:00:00.000Z'; // a vote time after both, inside the link's 7 days
const LINK_END = '2026-11-30T08:00:00.000Z'; // the old-format links' expiry (ttl)
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const statusOf = (r: Run) => r.response?.statusCode as number | undefined;
const bodyOf = (r: { response?: any }) => { try { return JSON.parse(r.response?.body ?? 'null'); } catch { return r.response?.body; } };
const say = (r: Run) => `${statusOf(r)} ${JSON.stringify(bodyOf(r)).slice(0, 240)}${r.error ? ` threw ${r.error.name}: ${r.error.message.slice(0, 200)}` : ''}`;
const VOTE = { scores: { technical: 4 }, rating: 'YES' };
const EXPIRED = { error: 'Scoring link has expired' };
const G = (n: number) => `int042guest${String(n).padStart(4, '0')}`.padEnd(43, 'Qz7w');
/** Old-format tokens look like the UUIDs the old path made. */
const OLD = (n: number) => `0e4f2c1a-42aa-4b2c-9d35-${String(n).padStart(12, '0')}`;

/** A raw interview row of a company (new way with `sequence`; old way when sequence is null), and its hashed guest link if asked. */
function seedIv(t: Tables, o: { cand?: string; id: string; at?: string; company?: string; guest?: string; sequence?: number | null }): Tables {
  const cand = o.cand ?? K4.two;
  const company = o.company ?? A;
  const at = o.at ?? AT_OW;
  const panel = [P.p1, P.p2];
  const row: Record<string, any> = {
    PK: `CANDIDATE#${cand}`, SK: `INTERVIEW#${o.id}`, interviewId: o.id, candidateId: cand, tenant_id: company, tenantId: company, interviewType: 'TECHNICAL',
    scheduledAt: at, panelMemberIds: panel, votesRequired: panel.length, votesSubmitted: 0, status: 'SCHEDULED', createdAt: H(-48),
    criteria_snapshot: [{ key: 'technical', label: 'Technical' }], PANEL_FEEDBACK_PENDING_COUNT: panel.length,
  };
  if (o.sequence !== null) Object.assign(row, { sequence: o.sequence ?? 1, length_minutes: 60, where: 'IN_PERSON', place: SECRET.place, booked_by: SUB.recA, booked_at: H(-48) });
  if (o.guest) row['guest_link_hash'] = sha(o.guest);
  const rows = [av(row)];
  if (o.guest) {
    const h = sha(o.guest);
    rows.push(av({ PK: `SCORING_LINK#${h}`, SK: 'META', token_hash: h, interview_id: o.id, candidate_id: cand, guest_email: SECRET.guest, expires_at: LINK_END, used_at: null, tenant_id: company, created_by: SUB.recA, created_at: H(-48), ttl: Math.floor(Date.parse(LINK_END) / 1000) }));
  }
  return withRows(t, rows);
}

/** The two rows today's panel-member path writes for one old-format link (token-indexed and candidate-indexed). */
function oldLink(t: Tables, o: { token: string; iv: string; cand?: string; company?: string; pm?: string; used?: boolean; end?: string }): Tables {
  const cand = o.cand ?? K4.two;
  const company = o.company ?? A;
  const end = o.end ?? LINK_END;
  const shared = {
    token: o.token, candidateId: cand, tenantId: company, tenant_id: company, panelMemberId: o.pm ?? 'pm-int042-outside', panelMemberEmail: 'outside.panel@int042.example',
    panelMemberName: 'Outside Panel', panelMemberRole: 'Area manager', interviewId: o.iv, createdBy: SUB.recA, createdAt: H(-30), expiresAt: end,
    ttl: Math.floor(Date.parse(end) / 1000), used: o.used ?? false,
  };
  return withRows(t, [av({ PK: `SCORING_LINK#${o.token}`, SK: 'META', ...shared }), av({ PK: `CANDIDATE#${cand}`, SK: `SCORING_LINK#${o.token}`, ...shared })]);
}

const stateOf = (t: Tables) => rowsOf(t, TABLE.state).map((x) => JSON.stringify(x)).sort();
/** The state rows a run added (+) or took away or changed (-), short. Empty when nothing changed. */
function changes(before: Tables, after: Tables): string[] {
  const a = new Set(stateOf(before));
  const b = new Set(stateOf(after));
  return [...[...b].filter((x) => !a.has(x)).map((x) => `+ ${x.slice(0, 160)}`), ...[...a].filter((x) => !b.has(x)).map((x) => `- ${x.slice(0, 160)}`)];
}
const ivOf = (t: Tables, cand: string, iv: string) => rowsOf(t, TABLE.state).find((x) => x['PK'] === `CANDIDATE#${cand}` && x['SK'] === `INTERVIEW#${iv}`);
const linkOf = (t: Tables, token: string) => rowsOf(t, TABLE.state).find((x) => x['PK'] === `SCORING_LINK#${token}` && x['SK'] === 'META');
const voteRows = (t: Tables, cand: string, iv: string) => rowsOf(t, TABLE.state).filter((x) => x['PK'] === `CANDIDATE#${cand}` && ((String(x['SK']).startsWith('VOTE#') && x['interviewId'] === iv) || String(x['SK']).startsWith(`VOTED#${iv}#`)));
const dynamo = (r: Run) => (r.calls as any[]).filter((c) => c.service === 'dynamodb');
const logsOf = (r: Run) => (r.calls as any[]).filter((c) => c.service === 'log').map((c) => `${c.message}${c.extra === undefined ? '' : ' ' + JSON.stringify(c.extra)}`);

/** The one expired answer and not one row changed (no vote, guard or counter row; the link not used). */
function refused(t: Tables, r: Run, label: string) {
  expect.soft([statusOf(r), bodyOf(r)], `${label}: the expired answer (got ${say(r)})`).toEqual([410, EXPIRED]);
  expect.soft(changes(t, r.tables), `${label}: nothing written`).toEqual([]);
}
/** A saved vote: 200, one vote on the interview by this link's guest, stamped with the company. */
function saved(t: Tables, r: Run, voter: string, cand: string, iv: string, label: string, company = A) {
  expect.soft([statusOf(r), bodyOf(r)], `${label}: saved (got ${say(r)})`).toEqual([200, { saved: true }]);
  const before = voteRows(t, cand, iv).filter((x) => String(x['SK']).startsWith('VOTE#')).length;
  const votes = voteRows(r.tables, cand, iv).filter((x) => String(x['SK']).startsWith('VOTE#'));
  expect.soft(votes.length, `${label}: one new vote on the interview`).toBe(before + 1);
  const mine = votes.filter((x) => x['voterId'] === voter);
  expect.soft(mine.length, `${label}: the vote is this link's guest's (${voter})`).toBe(1);
  expect.soft(mine[0]?.['tenant_id'], `${label}: the vote row carries the company`).toBe(company);
}
const oldVoter = (token: string) => `GUEST#${token.slice(0, 16)}`;
const hashVoter = (raw: string) => `GUEST#${sha(raw).slice(0, 16)}`;

test.describe('INT-04.2 Old-format panel links work only for their own interview, and no new ones are made (NH-350)', () => {
  // ---------------------------------------------------------------- AC-1

  test('AC-1 An old-format link on an interview booked or rescheduled the new way gets the expired answer on GET and POST, writes nothing, and loses a race with a reschedule', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(120_000);

    // (a) Booked the new way (sequence 1, and sequence 2 after a later reschedule): both routes give the one expired answer; nothing written.
    for (const seq of [1, 2]) {
      const io = `iv-int042-new-${seq}`;
      const tok = OLD(10 + seq);
      const t = oldLink(seedIv(world(), { id: io, sequence: seq }), { token: tok, iv: io });
      refused(t, guestVote(tok, VOTE, t, { now: V_OW }), `(a) sequence ${seq}: POST`);
      refused(t, guestRead(tok, t, { now: V_OW }), `(a) sequence ${seq}: GET after the start`);
      refused(t, guestRead(tok, t, { now: NOW }), `(a) sequence ${seq}: GET before the start`);
    }

    // (b) Booked the old way, then rescheduled through INT-01 (it turns new-way, sequence 1): the link that worked before is refused.
    {
      const io = 'iv-int042-moved';
      const tok = OLD(21);
      const t = oldLink(seedIv(world(), { id: io, sequence: null }), { token: tok, iv: io });
      const before = guestRead(tok, t, { now: NOW });
      expect.soft(statusOf(before), `(b) before the reschedule the link opens (got ${say(before)})`).toBe(200);
      const re = act(W.recruiter, K4.two, io, { action: 'reschedule', at: AT_OW2 }, t);
      expect(statusOf(re), `(b) the reschedule (got ${say(re)})`).toBe(200);
      expect(ivOf(re.tables, K4.two, io)?.['sequence'], '(b) the interview is now new-way, sequence 1').toBe(1);
      refused(re.tables, guestVote(tok, VOTE, re.tables, { now: V_OW }), '(b) POST after the reschedule');
      refused(re.tables, guestRead(tok, re.tables, { now: V_OW }), '(b) GET after the reschedule');
    }

    // (c) The race (T42-1): the vote read an old-way copy, and the interview turns new-way before its transaction lands.
    const io = 'iv-int042-race';
    const tok = OLD(31);
    const t = oldLink(seedIv(world(), { id: io, sequence: null }), { token: tok, iv: io });
    const key = { PK: `CANDIDATE#${K4.two}`, SK: `INTERVIEW#${io}` };
    const races: [string, any][] = [
      ['(c1) the row turns new-way (sequence 1, time kept)', { raw: { table: TABLE.state, key, set: { sequence: 1 } } }],
      ['(c2) a real reschedule', { req: { route: ROUTE.act, who: W.recruiter, path: { id: K4.two, interviewId: io }, body: { action: 'reschedule', at: AT_LATE } }, now: V_OW }],
    ];
    for (const [label, run] of races) {
      const r = guestVote(tok, VOTE, t, withHooks([{ when: 'before', match: `VOTED#${io}#`, runs: [run] }], { now: V_OW }));
      expect(fires(r).length, `${label}: the hook fired once, before the vote's transaction`).toBe(1);
      expect.soft(ivOf(r.tables, K4.two, io)?.['sequence'], `${label}: the interview is new-way after the race`).toBe(1);
      const own = dynamo(r).filter((c) => c.op === 'TransactWriteItems' && JSON.stringify(c.input).includes(`VOTED#${io}#`));
      expect.soft(own.length, `${label}: the vote's transaction was tried`).toBeGreaterThan(0);
      expect.soft([statusOf(r), bodyOf(r)], `${label}: the expired answer (got ${say(r)})`).toEqual([410, EXPIRED]);
      expect.soft(voteRows(r.tables, K4.two, io), `${label}: no vote and no guard row`).toEqual([]);
      expect.soft(linkOf(r.tables, tok)?.['used'], `${label}: the link is not used`).toBe(false);
      expect.soft(ivOf(r.tables, K4.two, io)?.['votesSubmitted'], `${label}: the counter did not move`).toBe(0);
    }
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 Links that work today still work: an old-format link on an old-way interview (GET and one POST), a hashed new-way guest link, a REC-07 link on an old-way interview, and the REC-07 path\'s 201 and 409', async ({}, testInfo) => {
    once(testInfo.project.name);

    // (a) An old-format link on an old-way interview (no sequence), after the start.
    {
      const io = 'iv-int042-old-way';
      const tok = OLD(41);
      const t = oldLink(seedIv(world(), { id: io, sequence: null }), { token: tok, iv: io });
      const g = guestRead(tok, t, { now: V_OW });
      expect.soft(statusOf(g), `(a) GET: 200 (got ${say(g)})`).toBe(200);
      const b = bodyOf(g) ?? {};
      expect.soft([b.candidate_first, b.interview_type, b.interview_at, b.open, (b.criteria ?? []).map((c: any) => c.key)], '(a) GET: the form fields as today').toEqual(['Amahle', 'TECHNICAL', AT_OW, true, ['technical']]);
      expect.soft(changes(t, g.tables), '(a) GET writes nothing').toEqual([]);
      const v = guestVote(tok, VOTE, t, { now: V_OW });
      saved(t, v, oldVoter(tok), K4.two, io, '(a) POST');
      expect.soft(linkOf(v.tables, tok)?.['used'], '(a) the link is then used').toBe(true);
      refused(v.tables, guestVote(tok, VOTE, v.tables, { now: V_OW }), '(a) a second POST');
    }

    // (b) A hashed new-way guest link named by guest_link_hash still votes (NH-287 rules unchanged).
    {
      const io = 'iv-int042-hashed';
      const t = seedIv(world(), { id: io, sequence: 1, guest: G(1) });
      saved(t, guestVote(G(1), VOTE, t, { now: V_OW }), hashVoter(G(1)), K4.two, io, '(b) the hashed new-way link');
    }

    // (c) and (d) The REC-07 path of generateScoringLink: 201 on an old-way interview (and that link votes), 409 USE_BOOKING on a new-way one.
    {
      const io = 'iv-int042-rec07';
      const t = seedIv(world(), { id: io, sequence: null });
      const lk = makeLink(W.recruiter, K4.two, { interview_id: io, guest_email: SECRET.guest }, t);
      expect(statusOf(lk), `(d) the REC-07 path on an old-way interview: 201 (got ${say(lk)})`).toBe(201);
      const raw = String(bodyOf(lk)?.token);
      expect.soft(Object.keys(bodyOf(lk) ?? {}).sort(), '(d) its answer is { token, expires_at } as today').toEqual(['expires_at', 'token']);
      saved(lk.tables, guestVote(raw, VOTE, lk.tables, { now: V_OW }), hashVoter(raw), K4.two, io, '(c) the REC-07 link');
      const nw = seedIv(world(), { id: 'iv-int042-rec07-new', sequence: 1 });
      const no = makeLink(W.recruiter, K4.two, { interview_id: 'iv-int042-rec07-new', guest_email: SECRET.guest }, nw);
      expect.soft([statusOf(no), bodyOf(no)], `(d) the REC-07 path on a new-way interview: 409 USE_BOOKING (got ${say(no)})`).toEqual([409, { error: 'Conflict', code: 'USE_BOOKING' }]);
      expect.soft(changes(nw, no.tables), '(d) and nothing written').toEqual([]);
    }
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 The panel-member path answers 410 OLD_ROUTE after the candidate read and makes nothing: no Query, no PutItem, no token or link in the answer or the log; another company\'s or a missing candidate stays 404; a wrong role is refused first', async ({}, testInfo) => {
    once(testInfo.project.name);
    const io = 'iv-int042-mint';
    const existing = OLD(51);
    const pm = 'pm-int042-existing';
    const t = oldLink(seedIv(world(), { id: io, sequence: null }), { token: existing, iv: io, pm });
    const body = (o: Record<string, unknown> = {}) => ({ panelMemberId: 'pm-int042-new', panelMemberEmail: 'new.panel@int042.example', panelMemberName: 'New Panel', panelMemberRole: 'Engineer', interviewId: io, ...o });
    const cases: [string, unknown][] = [
      ['with interviewId', body()],
      ['without interviewId', body({ interviewId: undefined })],
      ['a panelMemberId that already has a live link', body({ panelMemberId: pm })],
    ];
    const tenantsGet = (c: any) => c.op === 'GetItem' && c.table === TENANTS;
    const sagaGet = (c: any, cand: string) => c.op === 'GetItem' && c.table === TABLE.state && c.input?.Key?.PK?.S === `CANDIDATE#${cand}` && c.input?.Key?.SK?.S === 'SAGA';
    for (const [label, b] of cases) {
      const r = makeLink(W.recruiter, K4.two, JSON.parse(JSON.stringify(b)), t);
      expect.soft([statusOf(r), bodyOf(r)], `${label}: 410 OLD_ROUTE (got ${say(r)})`).toEqual([410, OLD_ROUTE]);
      expect.soft(String(r.response?.headers?.['Content-Type'] ?? r.response?.headers?.['content-type'] ?? ''), `${label}: a JSON answer`).toMatch(/^application\/json/);
      const calls = dynamo(r);
      expect.soft(calls.filter((c) => ['PutItem', 'Query', 'UpdateItem', 'DeleteItem', 'TransactWriteItems', 'BatchWriteItem'].includes(c.op)).map((c) => c.op), `${label}: no Query and no write`).toEqual([]);
      expect.soft(calls.map((c) => (tenantsGet(c) ? 'modules read' : sagaGet(c, K4.two) ? 'SAGA read' : `${c.op} ${c.table}`)), `${label}: the modules read, then the candidate (SAGA) read, and nothing else`).toEqual(['modules read', 'SAGA read']);
      expect.soft(changes(t, r.tables), `${label}: no row changed`).toEqual([]);
      const seen = [JSON.stringify(r.response ?? {}), ...logsOf(r)].join('\n');
      for (const needle of [existing, '/score?token=', 'scoringUrl', 'https://rec01.example']) expect.soft(seen.includes(needle), `${label}: neither the answer nor a log line holds ${needle}`).toBe(false);
      expect.soft(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/.test(seen), `${label}: no new token (a UUID) in the answer or a log line`).toBe(false);
    }

    // Company B's Recruiter naming A's candidate, and a candidate that does not exist: 404 as today, nothing written, no Query.
    for (const [label, who, cand] of [['B\'s Recruiter, A\'s candidate', W.recruiterB, K4.two], ['A\'s Recruiter, a missing candidate', W.recruiter, 'CAND-04INT042MISSINGAAAAAAA1']] as const) {
      const r = makeLink(who, cand, body(), t);
      expect.soft([statusOf(r), bodyOf(r)], `${label}: 404 (got ${say(r)})`).toEqual([404, { error: 'Not found' }]);
      expect.soft(dynamo(r).filter((c) => c.op !== 'GetItem').map((c) => c.op), `${label}: no Query and no write`).toEqual([]);
      expect.soft(dynamo(r).some((c) => sagaGet(c, cand)), `${label}: the candidate was read (the 404 comes from the candidate check)`).toBe(true);
      expect.soft(changes(t, r.tables), `${label}: no row changed`).toEqual([]);
    }
    // A B candidate asked for by B's own Recruiter: past the candidate check, the same 410.
    const bee = makeLink(W.recruiterB, K4.bee, body({ interviewId: undefined }), t);
    expect.soft([statusOf(bee), bodyOf(bee)], `B's Recruiter, B's candidate: 410 OLD_ROUTE (got ${say(bee)})`).toEqual([410, OLD_ROUTE]);
    expect.soft(changes(t, bee.tables), 'B\'s Recruiter, B\'s candidate: no row changed').toEqual([]);

    // A caller without the Recruiter role: the role answer comes first, before any AWS call (as today).
    const emp = makeLink(W.employee, K4.two, body(), t);
    expect.soft(statusOf(emp), `an employee: refused 403 (got ${say(emp)})`).toBe(403);
    expect.soft(dynamo(emp), 'an employee: no AWS call').toEqual([]);

    // The helper the child lock uses names exactly this path.
    expect.soft([isOldLinkMint(OLD_LINK_MINT, body()), isOldLinkMint(OLD_LINK_MINT, { interview_id: io, guest_email: SECRET.guest })], 'the panel-member body is the old path; the REC-07 body is not').toEqual([true, false]);
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 The panel list holds no token: link members stay listed with their access type, used flag and expiry, with no scoringLinkToken key; company B gets none of A\'s people or links', async ({}, testInfo) => {
    once(testInfo.project.name);
    const TOK_EXT = OLD(61);
    const TOK_SYS = OLD(62);
    const END = '2026-12-31T08:00:00.000Z';
    const sub = 'sub-t42-a1';
    const mail = 'amy.alpha@example.test';
    const t = tables5();
    t[TENANTS]!.push(av5({ pk: `USER#${sub}`, sk: `TENANT#${A}`, tenant_id: A }));
    const link = (token: string, o: Record<string, unknown>) => av5({ PK: `CANDIDATE#${ID.a1}`, SK: `SCORING_LINK#${token}`, token, candidateId: ID.a1, tenant_id: A, tenantId: A, panelMemberRole: 'Engineer', expiresAt: END, ttl: 4102444800, ...o });
    t[TABLE.state]!.push(
      link(TOK_EXT, { panelMemberId: 'ext-a', panelMemberEmail: 'ext.panel.a@example.test', panelMemberName: 'Ext Panel A', used: false }),
      link(TOK_SYS, { panelMemberId: sub, panelMemberEmail: mail, panelMemberName: 'Amy Alpha', used: true }),
    );
    const pool = { users: [{ username: mail, sub, status: 'CONFIRMED', attributes: { email: mail, given_name: 'Amy', family_name: 'Alpha' }, groups: ['manager'] }], groups: POOL_GROUPS };
    const staffA: Caller5 = { name: 'staff of A', groups: ['manager'], company: A };
    const staffB: Caller5 = { name: 'staff of B', groups: ['manager'], company: B, sub: 'sub-t42-staff-b' };

    const r = ask('getPanelMembers', staffA, { query: { candidateId: ID.a1 } }, { tables: t, pool });
    expect(statusOf(r), `A with A's candidate: 200 (got ${say(r)})`).toBe(200);
    const members = (bodyOf(r)?.members ?? []) as any[];
    const ext = members.find((m) => m.email === 'ext.panel.a@example.test');
    const sys = members.find((m) => m.email === mail);
    expect.soft([ext?.accessType, ext?.scoringLinkUsed, ext?.scoringLinkExpiry], 'the outside person is still listed as a link member, with its used flag and expiry').toEqual(['EMAIL_LINK', false, END]);
    expect.soft([sys?.accessType, sys?.scoringLinkUsed, sys?.scoringLinkExpiry], 'the pool person is still marked as a link member (used flag and expiry)').toEqual(['SYSTEM_ACCOUNT', true, END]);
    expect.soft(members.filter((m) => 'scoringLinkToken' in m).map((m) => m.email), 'no member has a scoringLinkToken key (not even null or empty)').toEqual([]);
    const text = r.response?.body ?? '';
    for (const tok of [TOK_EXT, TOK_SYS]) expect.soft(text.includes(tok), `the raw token ${tok} is nowhere in the body`).toBe(false);
    for (const tok of [TOK_EXT, TOK_SYS]) expect.soft(logsOf(r).filter((l) => l.includes(tok)), `no log line holds the raw token ${tok}`).toEqual([]);
    expect.soft(bodyOf(r)?.total, 'total matches the listed people').toBe(members.length);

    const stolen = ask('getPanelMembers', staffB, { query: { candidateId: ID.a1 } }, { tables: t, pool });
    expect.soft(statusOf(stolen), `B with A's candidate: 200 (got ${say(stolen)})`).toBe(200);
    expect.soft(JSON.stringify(bodyOf(stolen)), 'B with A\'s candidate: none of A\'s people or links').not.toMatch(new RegExp(`ext\\.panel\\.a|amy\\.alpha|${TOK_EXT}|${TOK_SYS}`));
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 Company walk: a company B old-format link never opens or scores A\'s interview; an A link with a body or header naming B or C changes nothing', async ({}, testInfo) => {
    once(testInfo.project.name);
    const io = 'iv-int042-walk';
    const base = seedIv(world(), { id: io, sequence: null });

    // A link row stamped with company B, pointing at A's old-way interview: the expired answer, nothing written, no A read on the tenants table.
    const tokB = OLD(71);
    const tb = oldLink(base, { token: tokB, iv: io, company: B });
    for (const [label, r] of [['POST', guestVote(tokB, VOTE, tb, { now: V_OW })], ['GET', guestRead(tokB, tb, { now: V_OW })]] as const) {
      refused(tb, r, `B's link on A's interview, ${label}`);
      expect.soft(dynamo(r).filter((c) => c.table === TENANTS && JSON.stringify(c.input).includes(`TENANT#${A}`)).length, `B's link, ${label}: A's Company row is never read`).toBe(0);
    }
    // The same for B's link on a new-way interview of A (both refusals hold together).
    const nw = oldLink(seedIv(world(), { id: 'iv-int042-walk-new', sequence: 1 }), { token: tokB, iv: 'iv-int042-walk-new', company: B });
    refused(nw, guestVote(tokB, VOTE, nw, { now: V_OW }), 'B\'s link on A\'s new-way interview, POST');

    // A's own link with B or C named in the body, the headers and the query: saved for A, as without them.
    const tokA = OLD(72);
    const ta = oldLink(base, { token: tokA, iv: io });
    for (const other of [B, 'ten_cccccccccccccccccccccccccc']) {
      const r = call({ route: ROUTE.guestVote, path: { token: tokA }, body: { ...VOTE, tenantId: other, tenant_id: other }, headers: { 'x-tenant-id': other }, query: { tenant_id: other } }, ta, { now: V_OW });
      saved(ta, r, oldVoter(tokA), K4.two, io, `A's link naming ${other}`);
      expect.soft(rowsOf(r.tables, TABLE.state).filter((x) => x['tenant_id'] === other || x['tenantId'] === other).length, `A's link naming ${other}: no row of ${other} written`).toBe(rowsOf(ta, TABLE.state).filter((x) => x['tenant_id'] === other || x['tenantId'] === other).length);
    }
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 Nothing else moves on these routes: a saved old-way vote and the REC-07 path answer as today, and no run writes a new log line', async ({}, testInfo) => {
    once(testInfo.project.name);
    const io = 'iv-int042-quiet';
    const tok = OLD(81);
    const t = oldLink(seedIv(world(), { id: io, sequence: null }), { token: tok, iv: io });
    const tn = oldLink(seedIv(world(), { id: io, sequence: 1 }), { token: tok, iv: io });
    const runs: [string, Run][] = [
      ['old link, old way, POST', guestVote(tok, VOTE, t, { now: V_OW })],
      ['old link, new way, POST', guestVote(tok, VOTE, tn, { now: V_OW })],
      ['old link, new way, GET', guestRead(tok, tn, { now: V_OW })],
      ['panel-member path', makeLink(W.recruiter, K4.two, { panelMemberId: 'pm-q', panelMemberEmail: 'q@int042.example', panelMemberName: 'Q', panelMemberRole: 'Engineer' }, t)],
      ['REC-07 path', makeLink(W.recruiter, K4.two, { interview_id: io, guest_email: SECRET.guest }, t)],
    ];
    // The answers that do not change with this card (the refusals and the 410 are AC-1 and AC-3's).
    const same = runs.filter(([label]) => label === 'old link, old way, POST' || label === 'REC-07 path');
    expect.soft(same.map(([label, r]) => `${label}: ${statusOf(r)} ${JSON.stringify(Object.keys(bodyOf(r) ?? {}).sort())}`), 'today\'s answers').toEqual(['old link, old way, POST: 200 ["saved"]', 'REC-07 path: 201 ["expires_at","token"]']);
    for (const [label, r] of runs) {
      expect.soft(r.error, `${label}: the handler did not throw`).toBeUndefined();
      // The only log line these runs may write is today's "Scoring link generated" line (no token in it).
      expect.soft(logsOf(r).filter((l) => !l.startsWith('Scoring link generated ')), `${label}: no new log line`).toEqual([]);
    }
  });
});
