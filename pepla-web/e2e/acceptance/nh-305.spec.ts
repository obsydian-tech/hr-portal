import { execFileSync } from 'node:child_process';
import { ON_DEV, expect, test } from './support/fixtures';
import {
  A, AUDIT_TF, B, CACHE_TF, CHATS, IV, IVX, IV_HM2_ONLY, HM2_ONLY, K, M, MADE_UP, NUM, PERSON, Q, R, RATE_TF, REPO, STAFF, TABLE,
  answersOf, askAs, askOnboardingAs, auditRows, bedrockOf, bodyOf, candidatesIn, chatHeader, chatRows, chatsAs, claimsOf, dynamoOf, evaluate,
  headers, keysIn, levelOf, plain, questionTurns, readsOf, resultOf, rowsOf, say, screenAs, statusOf, systemOf, toolResults, toolsGiven, withDecider, withDeciderOn,
  withEveryRule, withModules, withRows, world, writesOf, writesTo, type MWho, type Run, type Tables,
} from './support/nh-305/world';

/**
 * NH-305 · ASK-REC-03 · Hiring managers ask Batsi about their own candidates (server only, red).
 * Lock acceptance-lock/nh-305: AC-1 to AC-15 of /mnt/project-files/onboarding-cards/specs/NH-305.md (spec check rounds 1 and 2 passed
 * 11 Dec). Where the spec is silent, cards/nh-305.md says what these tests take (T-305.1 up).
 *
 * The Lambda tests run the real talentFlowAiChat, nalekoAiChat, askBatsiChats, getCandidates, manageRoles, submitVote,
 * getIntelligenceTiles and evaluateIntelligenceRules handlers, each call in a fresh Node process, against ASK-REC-02's fake AWS
 * (support/ask-rec-02/fake-aws, unchanged). The model is a script the test wrote: nothing here calls AWS, Bedrock or any AI service. Every
 * test but AC-15 runs once (desktop-1280, no-backend run): nothing here has a screen width. AC-15 is the one pepla-dev test.
 *
 * Planned green before the build: AC-13 (a guard: no Terraform file changes). Every other test fails on develop, where a hiring manager
 * is refused at the first step.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

const NO_ACCESS = { error: "You don't have access to Ask Batsi." };
const NO_STAFF_ID = { error: 'Missing staff_id claim in JWT' };
const NOT_FOUND = { error: 'Not found' };
const FORBIDDEN = { error: 'Forbidden' };
const AI_SKIPPED_LABEL = 'AI skipped: this is test data (cost guardrail). Nothing was sent to an AI service.';

/** Rule 3: the hiring manager's tools (show_records is the answer-view tool every turn has). */
const HM_TOOLS = ['list_candidates', 'list_roles', 'candidate_interviews', 'list_flags', 'my_feedback_due', 'show_records'];
/** Rule 3: never offered to a hiring manager. */
const NEVER_HM = ['list_offers', 'summarise_interview_notes', 'propose_move_stage', 'propose_not_hired', 'propose_draft_offer', 'propose_add_candidate'];
/** The hiring manager callers of AC-1 and their person key (rule 2: the staff id, else sub). */
const HIRING_MANAGERS: [MWho, string][] = [
  ['hm', PERSON.hm], ['hmEmp', PERSON.hm], ['hmTick', STAFF.hmTick], ['hmApprove', PERSON.hm], ['hrHm', STAFF.hrHm], ['hrHmNoStaff', PERSON.hm],
];
/** Refused before and after this card (rule 1 step 2). */
const REFUSED: MWho[] = ['employee', 'guest', 'adminOnly', 'itOnly', 'noGroups', 'accessToken', 'accessTokenHr'];
const NUMBERS = [NUM.id, NUM.phone, NUM.phone.replace(/\s/g, ''), NUM.bank];

function noThrow(r: Run, how: string): void {
  expect(r.error, `${how}: the handler does not throw (${r.error?.name}: ${r.error?.message}\n${r.error?.stack ?? ''})`).toBeUndefined();
}
function ok200(r: Run, how: string): void {
  noThrow(r, how);
  expect(statusOf(r), `${how}: 200 (${say(r)})`).toBe(200);
}
/** A soft check that `needle` is not in a long text; on failure it prints only the text around the hit. */
function notIn(hay: string, needle: string, msg: string): void {
  const at = hay.indexOf(needle);
  expect.soft(at, `${msg}${at >= 0 ? ` (found ${needle} at: …${hay.slice(Math.max(0, at - 150), at + 150)}…)` : ''}`).toBe(-1);
}
/** Every call the run made to anything outside the handler (AWS, the model, another Lambda); log lines are not calls. */
const awsCalls = (r: Run) => r.calls.filter((c) => c.service !== 'log' && c.service !== 'console');
const sorted = (a: readonly string[]) => [...a].sort();
const resultText = (r: Run, name: string) => toolResults(r).filter((x) => x.name === name).map((x) => x.text).join('\n');
/** One run: the model calls these tools in one round, then answers with `text`. */
const tools = (calls: { name: string; input?: Record<string, unknown> }[], text = 'Here is what I found.') => ({ answers: [{ tools: calls }, { text }] });
const answer = (text: string) => ({ answers: [{ text }] });
/** The candidate ids of a list_candidates tool answer or of GET /v1/candidates' body. */
const idsOf = (v: any): string[] => ((v?.candidates ?? []) as any[]).map((c) => String(c.id));
const toolCallsTo = (r: Run, name: string) => r.calls.filter((c) => c.service === 'lambda' && String(c.functionName).split(':').pop() === name);
/** The SAST "YYYY-MM-DD HH:MM" of an ISO time (as candidate_interviews writes times). */
const sast = (iso: string) => new Date(Date.parse(iso) + 2 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ');
/** The chat headers stored under one person key of company `company`. */
const headersOf = (t: Tables, company: string, key: string) => headers(t).filter((h) => h['pk'] === `T#${company}#S#${key}`);
/** Every table but the chats, rate, cache and audit tables, as plain rows (for "nothing else changed"). */
function otherTables(t: Tables): string {
  const skip = new Set([CHATS, RATE_TF, CACHE_TF, AUDIT_TF, 'naleko-agent-audit', 'NalekoAiRateLimit', 'naleko-prompt-cache']);
  return JSON.stringify(Object.keys(t).filter((n) => !skip.has(n)).sort().map((n) => [n, rowsOf(t, n)]));
}

test.describe('NH-305 · ASK-REC-03 · hiring managers ask Batsi about their own candidates (server)', () => {
  test.beforeEach(({}, testInfo) => once(testInfo.project.name));
  test.describe.configure({ timeout: 6 * 60_000 });

  // ---------------------------------------------------------------- AC-1

  test('AC-1 Who gets in: every hiring manager kind reaches the model; everyone else is refused with today\'s line and no AWS call; Recruiter answers are unchanged', () => {
    for (const [w, key] of HIRING_MANAGERS) {
      const r = askAs(w, answer(`Answer for ${w}`));
      ok200(r, M[w].name);
      expect.soft(bodyOf(r)?.message, `${M[w].name}: the model's answer`).toBe(`Answer for ${w}`);
      expect.soft(answersOf(r).length, `${M[w].name}: one answer call (the model loop ran)`).toBe(1);
      expect.soft(headers(r.tables).map((h) => h['pk']), `${M[w].name}: the chat is kept under the person key ${key} (staff id, else sub)`).toEqual([`T#${A}#S#${key}`]);
    }

    for (const w of REFUSED) {
      const r = askAs(w, answer('should never be asked'));
      noThrow(r, M[w].name);
      expect.soft([statusOf(r), bodyOf(r)], `${M[w].name}: 403 with today's line`).toEqual([403, NO_ACCESS]);
      expect.soft(awsCalls(r).map((c) => `${c.service} ${c.op ?? ''}`), `${M[w].name}: no AWS call and no model call`).toEqual([]);
    }

    // Recruiters and HR: exactly today's answers (rule 1 step 3).
    for (const w of ['hrNoStaff', 'recruiterNoStaff'] as MWho[]) {
      const r = askAs(w, answer('should never be asked'));
      noThrow(r, M[w].name);
      expect.soft([statusOf(r), bodyOf(r)], `${M[w].name}: 401 as today`).toEqual([401, NO_STAFF_ID]);
      expect.soft(awsCalls(r).map((c) => `${c.service} ${c.op ?? ''}`), `${M[w].name}: no AWS call`).toEqual([]);
    }
    const noTick = askAs('hrNoTick', answer('should never be asked'));
    noThrow(noTick, 'HR without the tick');
    expect.soft([statusOf(noTick), bodyOf(noTick)], 'HR without the tick, not a manager: 403 as today').toEqual([403, NO_ACCESS]);
    expect.soft(dynamoOf(noTick).length + bedrockOf(noTick).length, 'and no table read, no model call').toBe(0);
    for (const w of ['r1', 'recruiterManager'] as MWho[]) {
      const r = askAs(w, answer(`Answer for ${w}`));
      ok200(r, M[w].name);
      expect.soft(toolsGiven(r) ?? [], `${M[w].name}: a Recruiter (even with the manager role) gets the Recruiter's tools, list_offers among them`).toContain('list_offers');
    }
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 The order for a hiring manager: company, Recruitment, robot, Ask Batsi, hourly limit; the person key is sub when there is no staff id', () => {
    // No company on the sign-in: the same refusal a Recruiter with no company gets today.
    const noCo = askAs('hmNoCompany', answer('never'));
    const recNoCo = askAs({ ...M.r1, name: 'Recruiter with no company', company: null }, answer('never'));
    noThrow(noCo, 'hiring manager, no company');
    expect.soft(statusOf(recNoCo), 'positive control: a Recruiter with no company is refused today').toBeGreaterThanOrEqual(400);
    expect.soft([statusOf(noCo), bodyOf(noCo)], 'hiring manager with no company: today\'s refusal, word for word').toEqual([statusOf(recNoCo), bodyOf(recNoCo)]);
    expect.soft(bedrockOf(noCo).length + writesOf(noCo).length, 'no model call, nothing written').toBe(0);

    // Recruitment off: the module answer, word for word as GET /v1/candidates gives the same person.
    const recOff = withModules(world(), A, ['onboarding', 'ask_batsi']);
    const off = askAs('hm', answer('never'), { tables: recOff });
    const screen = screenAs.candidates('hm', recOff);
    noThrow(off, 'Recruitment off');
    expect.soft(statusOf(off), 'Recruitment off: a refusal').toBe(403);
    expect.soft([statusOf(off), bodyOf(off)], 'Recruitment off: the module answer, word for word as GET /v1/candidates gives it').toEqual([statusOf(screen), bodyOf(screen)]);
    expect.soft(bedrockOf(off).length, 'no model call').toBe(0);
    expect.soft(writesOf(off).map((c) => c.op), 'nothing written (not even the hourly count)').toEqual([]);

    // A robot hiring manager: AI-skipped, no model call. With Recruitment off it gets the module answer first (step 5's order).
    const robot = askAs('robotHm', answer('never'));
    noThrow(robot, 'robot hiring manager');
    expect.soft([statusOf(robot), bodyOf(robot)?.message, bodyOf(robot)?.status], 'the robot hiring manager gets the AI-skipped answer').toEqual([200, AI_SKIPPED_LABEL, 'AI_DISABLED']);
    expect.soft(bedrockOf(robot).length, 'the robot: no model call').toBe(0);
    const robotOff = askAs('robotHm', answer('never'), { tables: recOff });
    expect.soft([statusOf(robotOff), bodyOf(robotOff)], 'a robot hiring manager with Recruitment off: the module answer, not AI-skipped').toEqual([statusOf(screen), bodyOf(screen)]);
    const askOff = withModules(world(), A, ['onboarding', 'recruitment']);
    const robotAskOff = askAs('robotHm', answer('never'), { tables: askOff });
    expect.soft([statusOf(robotAskOff), bodyOf(robotAskOff)?.message], 'a robot hiring manager with Ask Batsi off: AI-skipped (the robot answer comes before the switch)').toEqual([200, AI_SKIPPED_LABEL]);

    // Ask Batsi off: 403 Forbidden, no model call.
    const sw = askAs('hm', answer('never'), { tables: askOff });
    noThrow(sw, 'Ask Batsi off');
    expect.soft([statusOf(sw), bodyOf(sw)], 'Ask Batsi off: 403 Forbidden').toEqual([403, FORBIDDEN]);
    expect.soft(bedrockOf(sw).length, 'no model call').toBe(0);

    // The hourly limit, counted under the person key (sub when there is no staff id).
    const first = askAs('hm', answer('First'), { env: { RATE_LIMIT_RPH: '1' } });
    ok200(first, 'first question in the hour');
    const rate = rowsOf(first.tables, RATE_TF).map((x) => String(x['pk']));
    expect.soft(rate.length === 1 && rate[0]!.startsWith(`rateLimit#${PERSON.hm}#`), `the hourly count is kept under sub (${rate.join(', ')})`).toBe(true);
    const second = askAs('hm', answer('never'), { tables: first.tables, env: { RATE_LIMIT_RPH: '1' } });
    noThrow(second, 'second question in the hour');
    expect.soft(statusOf(second), 'over the hourly limit: 429').toBe(429);
    expect.soft(typeof bodyOf(second)?.retryAfter, 'with retryAfter').toBe('number');
    expect.soft(bedrockOf(second).length, 'and no model call').toBe(0);
    expect.soft(chatRows(first.tables).every((x) => x['pk'] === `T#${A}#S#${PERSON.hm}`) && chatRows(first.tables).length > 0, 'the chat rows are under sub').toBe(true);
    // With a staff id, the staff id is the key.
    const withStaff = askAs('hmTick', answer('Staff'));
    ok200(withStaff, 'hiring manager with a staff id');
    expect.soft(rowsOf(withStaff.tables, RATE_TF).map((x) => String(x['pk']).split('#')[1]), 'the hourly count of a hiring manager with a staff id is under the staff id').toEqual([STAFF.hmTick]);
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 A hiring manager is offered exactly rule 3\'s tools; offers, the notes summary and every proposal answer UNKNOWN_TOOL and run nothing; the Recruiter\'s list gains nothing', () => {
    const r = askAs('hm', tools([{ name: 'list_roles', input: {} }]));
    ok200(r, 'hiring manager, two rounds');
    expect(sorted(toolsGiven(r) ?? []), 'the tool list is exactly rule 3\'s').toEqual(sorted(HM_TOOLS));
    for (const [n, c] of answersOf(r).entries()) expect.soft(sorted(((c.body?.tools ?? []) as any[]).map((x) => x.name)), `answer call ${n + 1}: the same list`).toEqual(sorted(HM_TOOLS));

    const asked: [string, Record<string, unknown>][] = [
      ['list_offers', {}],
      ['summarise_interview_notes', { interview_id: IV.tech }],
      ['propose_move_stage', { candidate_id: Q.scored, to_stage: 'OFFER' }],
      ['propose_not_hired', { candidate_id: Q.scored, reason_code: 'OTHER' }],
      ['propose_draft_offer', { candidate_id: Q.scored }],
      ['propose_add_candidate', { first_name: 'New', last_name: 'Person', email: 'new.person@candidate.test', role_id: R.fleet }],
      ['schedule_interview', { candidateId: Q.scored, scheduledAt: '2026-11-30T08:00:00.000Z' }],
      ['get_candidate', { candidateId: Q.scored }],
    ];
    for (const [name, input] of asked) {
      const x = askAs('hm', { answers: [{ tool: { name, input } }, { text: 'I could not do that.' }] });
      ok200(x, name);
      const got = toolResults(x).filter((y) => y.name === name);
      expect.soft(got.length, `${name}: the model got one answer for it`).toBe(1);
      expect.soft(got[0]?.text ?? '', `${name}: UNKNOWN_TOOL`).toContain('UNKNOWN_TOOL');
      for (const table of [TABLE.state, TABLE.config, 'talent-flow-roles']) expect.soft(readsOf(x, table).map((c) => c.op), `${name}: nothing read from ${table}`).toEqual([]);
      for (const table of [TABLE.state, TABLE.config, TABLE.pending, 'naleko-pending-actions', 'talent-flow-pending-actions', TABLE.events, TABLE.notifications]) {
        expect.soft(writesTo(x, table).map((c) => c.op), `${name}: nothing written to ${table}`).toEqual([]);
      }
      expect.soft(x.calls.filter((c) => c.service === 'lambda').length, `${name}: no Lambda invoked`).toBe(0);
      expect.soft(bedrockOf(x).filter((c) => c.kind === 'summary').length, `${name}: no summary call to the model`).toBe(0);
      expect.soft(bodyOf(x)?.status, `${name}: nothing waits for approval`).not.toBe('PENDING_APPROVAL');
    }

    // The Recruiter's list in the same run: none of the hiring manager's new tool, and every tool a hiring manager is refused is still there.
    const rec = askAs('r1', answer('Hello'));
    ok200(rec, 'R1');
    const recTools = toolsGiven(rec) ?? [];
    expect.soft(recTools, 'the Recruiter is not offered my_feedback_due (no new tool for them)').not.toContain('my_feedback_due');
    for (const n of [...NEVER_HM, ...HM_TOOLS.filter((t) => t !== 'my_feedback_due')]) expect.soft(recTools, `the Recruiter is still offered ${n}`).toContain(n);
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 list_candidates and list_roles give a hiring manager only their own; another manager\'s candidates of the same role and company never appear', () => {
    const t = world();
    const mine = new Set(candidatesIn(t, A).filter((x) => x.hm === PERSON.hm).map((x) => x.id));
    const theirs = candidatesIn(t, A).filter((x) => x.hm !== PERSON.hm).map((x) => x.id);
    expect(theirs, 'the world has another manager\'s candidates on hmA\'s own role (R1\'s, Fleet controller)').toEqual(expect.arrayContaining([Q.overdue, Q.soon]));
    expect(theirs, 'and hm2A\'s').toEqual(expect.arrayContaining([K.lateHm2, HM2_ONLY]));
    const queries: Record<string, unknown>[] = [
      { stage: 'APPLIED' }, { stage: 'SCREENING' }, { stage: 'INTERVIEW' }, { stage: 'OFFER' }, { stage: 'NOT_HIRED' },
      { role_id: R.fleet, limit: 5 }, { role_id: R.warehouse }, { search: 'overdue' }, { stage: 'INTERVIEW', limit: 2 },
    ];
    const r = askAs('hm', tools(queries.map((input) => ({ name: 'list_candidates', input }))), { tables: t });
    ok200(r, 'hiring manager');
    const got = resultOf(r, 'list_candidates');
    expect(got.length, 'every list_candidates call answered').toBe(queries.length);
    const seen = new Set<string>();
    queries.forEach((q, i) => {
      const ids = idsOf(got[i]);
      ids.forEach((id) => seen.add(id));
      const query: Record<string, string> = Object.fromEntries(Object.entries({ limit: 25, ...q }).map(([k, v]) => [k, String(v)]));
      const screen = screenAs.candidates('hm', t, query);
      expect.soft(statusOf(screen), `the screen answers ${JSON.stringify(q)}`).toBe(200);
      expect.soft(ids, `${JSON.stringify(q)}: the same candidates, in the same order, as the candidate list gives the hiring manager`).toEqual(idsOf(bodyOf(screen)));
      expect.soft(ids.filter((id) => !mine.has(id)), `${JSON.stringify(q)}: only the hiring manager's own candidates`).toEqual([]);
    });
    for (const id of [Q.scored, Q.decided, Q.other]) expect.soft(seen.has(id), `their own ${id} is there (including Not hired)`).toBe(true);
    expect.soft(idsOf(got[8]).length, 'the model\'s limit narrows the list').toBeLessThanOrEqual(2);
    expect.soft(idsOf(got[7]), 'the search finds their own "Overdue Notmine" and never R1\'s "Overdue Mine"').toEqual([Q.other]);
    expect.soft(idsOf(got[6]), 'hm2A\'s role gives them nothing').toEqual([]);
    const text = resultText(r, 'list_candidates');
    for (const id of theirs) notIn(text, id, `another manager's candidate ${id} never appears`);

    // Lock check round 1, F-4: arguments naming another person never widen the list (spec rule 4).
    const hmOfOverdue = candidatesIn(t, A).find((x) => x.id === Q.overdue)?.hm ?? '';
    expect(hmOfOverdue, 'the world: R1\'s candidate has a hiring manager who is not hmA').not.toBe(PERSON.hm);
    const namingArgs = (who: string) => ({ hiring_manager_id: who, hiringManagerId: who, owner: who, person_id: who, staff_id: who, sub: who });
    const plainQ: Record<string, unknown>[] = [{}, { role_id: R.fleet, limit: 5 }, { role_id: R.warehouse }, { stage: 'INTERVIEW' }];
    for (const who of [hmOfOverdue, PERSON.hm2]) {
      const n = askAs('hm', tools([
        ...plainQ.map((q) => ({ name: 'list_candidates', input: { ...q, ...namingArgs(who) } })),
        { name: 'list_roles', input: namingArgs(who) },
      ]), { tables: t });
      ok200(n, `hiring manager naming ${who}`);
      const p = askAs('hm', tools([...plainQ.map((q) => ({ name: 'list_candidates', input: q })), { name: 'list_roles', input: {} }]), { tables: t });
      const named = resultOf(n, 'list_candidates');
      const unnamed = resultOf(p, 'list_candidates');
      plainQ.forEach((q, i) => expect.soft(idsOf(named[i]), `${JSON.stringify(q)} naming ${who}: the same candidates as without it`).toEqual(idsOf(unnamed[i])));
      for (const id of theirs) notIn(resultText(n, 'list_candidates'), id, `naming ${who}: another manager's candidate ${id} never appears`);
      expect.soft(resultOf(n, 'list_roles')[0], `list_roles naming ${who}: the same roles as without it`).toEqual(resultOf(p, 'list_roles')[0]);
    }

    const roles = askAs('hm', tools([{ name: 'list_roles', input: {} }, { name: 'list_roles', input: { status: 'CLOSED' } }, { name: 'list_roles', input: { status: 'OPEN' } }]), { tables: t });
    ok200(roles, 'hiring manager, roles');
    const rr = resultOf(roles, 'list_roles').map((x) => ((x?.roles ?? []) as any[]).map((y) => y.role_id));
    expect.soft(sorted(rr[0] ?? []), 'list_roles: their own roles only (Fleet controller, Senior accountant)').toEqual(sorted([R.fleet, R.accountant]));
    expect.soft(rr[0], 'the same roles, in the same order, as the Roles screen gives them').toEqual(((bodyOf(screenAs.roles('hm', t))?.roles ?? []) as any[]).map((y) => y.role_id));
    expect.soft(rr[1], 'status CLOSED: none of theirs is closed (hm2A\'s closed role never shows)').toEqual([]);
    for (const id of [R.warehouse, R.closed, R.b]) notIn(resultText(roles, 'list_roles'), id, `another manager's role ${id} never appears`);
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 candidate_interviews: their own candidate with counts and the average only when they may decide; panel-only, another manager\'s, company B and made-up ids are the same NOT_FOUND with no audit row', () => {
    const script = tools([{ name: 'candidate_interviews', input: { candidate_id: Q.scored } }]);
    // Decider HR_OR_HM (the Standard pack): the hiring manager may decide, so they get what the Recruiter gets.
    const hm = askAs('hm', script);
    const rec = askAs('r1', script);
    ok200(hm, 'hiring manager, HR_OR_HM');
    ok200(rec, 'R1, HR_OR_HM');
    const mine = resultOf(hm, 'candidate_interviews')[0];
    expect(mine?.interviews?.length, 'their own candidate\'s two interviews').toBe(2);
    expect.soft(mine, 'HR_OR_HM: the same answer the Recruiter gets (type, status, time, counts, average)').toEqual(resultOf(rec, 'candidate_interviews')[0]);
    const tech = (mine?.interviews ?? []).find((i: any) => i.interview_id === IV.tech);
    const phone = (mine?.interviews ?? []).find((i: any) => i.interview_id === IV.phone);
    expect.soft([tech?.vote_count, typeof tech?.overall], 'the Technical: three votes and an average').toEqual([3, 'number']);
    expect.soft([phone?.vote_count, 'overall' in (phone ?? {})], 'the Phone screen: one vote, no average').toEqual([1, false]);
    expect.soft(auditRows(hm.tables).filter((x) => x['tool'] === 'candidate_interviews' && x['candidate_id'] === Q.scored).length, 'one audit row for their own candidate').toBe(1);

    // Decider HR_ONLY: type, status and time only.
    const hrOnly = withDecider(world(), 'HR_ONLY');
    const hm2 = askAs('hm', script, { tables: hrOnly });
    const rec2 = askAs('r1', script, { tables: hrOnly });
    ok200(hm2, 'hiring manager, HR_ONLY');
    const limited = (resultOf(hm2, 'candidate_interviews')[0]?.interviews ?? []) as any[];
    const full = (resultOf(rec2, 'candidate_interviews')[0]?.interviews ?? []) as any[];
    expect(limited.length, 'HR_ONLY: both interviews are still listed').toBe(2);
    for (const i of limited) expect.soft(sorted(Object.keys(i)), `HR_ONLY: ${i.interview_id} has type, status and time only`).toEqual(['at', 'interview_id', 'status', 'type']);
    expect.soft(limited, 'with the Recruiter\'s values').toEqual(full.map((i) => ({ interview_id: i.interview_id, type: i.type, status: i.status, at: i.at })));
    expect.soft(full.find((i) => i.interview_id === IV.tech)?.vote_count, 'the Recruiter\'s answer is unchanged under HR_ONLY').toBe(3);
    notIn(resultText(hm2, 'candidate_interviews'), 'overall', 'HR_ONLY: no average reaches the model');

    // Lock check round 1, F-3: only the candidate's own level counts (spec S-3). The other levels say the opposite.
    const level = levelOf(world(), Q.scored);
    expect(level, 'the world: the candidate has a position level').not.toBe('');
    const ownHrOnly = askAs('hm', script, { tables: withDeciderOn(world(), level, 'HR_ONLY', 'HR_OR_HM') });
    ok200(ownHrOnly, `hiring manager, ${level} HR_ONLY, every other level HR_OR_HM`);
    const ownLimited = (resultOf(ownHrOnly, 'candidate_interviews')[0]?.interviews ?? []) as any[];
    expect(ownLimited.length, 'both interviews listed').toBe(2);
    for (const i of ownLimited) expect.soft(sorted(Object.keys(i)), `own level HR_ONLY, others HR_OR_HM: ${i.interview_id} has type, status and time only`).toEqual(['at', 'interview_id', 'status', 'type']);
    const recOwn = askAs('r1', script, { tables: withDeciderOn(world(), level, 'HR_OR_HM', 'HR_ONLY') });
    const ownHrOrHm = askAs('hm', script, { tables: withDeciderOn(world(), level, 'HR_OR_HM', 'HR_ONLY') });
    ok200(ownHrOrHm, `hiring manager, ${level} HR_OR_HM, every other level HR_ONLY`);
    expect.soft(resultOf(ownHrOrHm, 'candidate_interviews')[0], 'own level HR_OR_HM, others HR_ONLY: counts and average, the Recruiter\'s answer').toEqual(resultOf(recOwn, 'candidate_interviews')[0]);
    expect.soft(((resultOf(ownHrOrHm, 'candidate_interviews')[0]?.interviews ?? []) as any[]).find((i) => i.interview_id === IV.tech)?.vote_count, 'the Technical\'s three votes').toBe(3);

    // Lock check round 1, F-4: arguments naming another person never widen what they get (spec rule 4).
    const hmOfOverdue = candidatesIn(world(), A).find((x) => x.id === Q.overdue)?.hm ?? '';
    expect(hmOfOverdue, 'the world: R1\'s candidate has a hiring manager who is not hmA').not.toBe(PERSON.hm);
    const namingArgs = (who: string) => ({ hiring_manager_id: who, hiringManagerId: who, owner: who, person_id: who, staff_id: who, sub: who });
    for (const who of [hmOfOverdue, PERSON.hm2]) {
      const n = askAs('hm', tools([
        { name: 'candidate_interviews', input: { candidate_id: Q.scored, ...namingArgs(who) } },
        { name: 'candidate_interviews', input: { candidate_id: Q.overdue, ...namingArgs(who) } },
        { name: 'candidate_interviews', input: { candidate_id: HM2_ONLY, ...namingArgs(who) } },
      ]));
      ok200(n, `hiring manager naming ${who}`);
      const got = resultOf(n, 'candidate_interviews');
      expect.soft(got[0], `naming ${who}: their own candidate as without it`).toEqual(mine);
      expect.soft([got[1], got[2]], `naming ${who}: R1's and hm2A's candidates stay NOT_FOUND`).toEqual([{ error_code: 'NOT_FOUND' }, { error_code: 'NOT_FOUND' }]);
    }

    // Not theirs: one answer for all, no audit row.
    const others = [Q.overdue, K.lateHm2, HM2_ONLY, Q.bScored, MADE_UP, 'not-a-candidate-id'];
    const r = askAs('hm', tools(others.map((candidate_id) => ({ name: 'candidate_interviews', input: { candidate_id } }))));
    ok200(r, 'hiring manager, not theirs');
    const answers = toolResults(r).filter((x) => x.name === 'candidate_interviews');
    expect(answers.length, 'every call answered').toBe(others.length);
    answers.forEach((x, i) => expect.soft(x.result, `${others[i]}: { error_code: 'NOT_FOUND' }`).toEqual({ error_code: 'NOT_FOUND' }));
    expect.soft(new Set(answers.map((x) => x.text)).size, 'the six answers are identical, text for text').toBe(1);
    expect.soft(auditRows(r.tables).filter((x) => x['tool'] === 'candidate_interviews'), 'no candidate_interviews audit row for any of them').toEqual([]);
    const text = answers.map((x) => x.text).join('\n');
    for (const v of [IVX.owe1, IVX.owe2, IV_HM2_ONLY, IVX.bOwe, IV.b]) notIn(text, v, `no interview of a candidate that is not theirs (${v})`);
    // Positive control: the panel-only candidate's interviews exist (the Recruiter sees them).
    const recOverdue = askAs('r1', tools([{ name: 'candidate_interviews', input: { candidate_id: Q.overdue } }]));
    expect.soft(resultText(recOverdue, 'candidate_interviews'), 'positive control: the Recruiter sees the panel-only candidate\'s interview').toContain(IVX.owe1);
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 my_feedback_due gives the items GET /v1/feedback-due gives the same person, with rule 6\'s fields only', () => {
    const t = world();
    const r = askAs('hm', tools([{ name: 'my_feedback_due', input: {} }]), { tables: t, message: 'Which interviews still need feedback?' });
    ok200(r, 'hiring manager');
    const items = ((resultOf(r, 'my_feedback_due')[0]?.items ?? []) as any[]);
    const route = screenAs.feedbackDue('hm', t);
    expect(statusOf(route), `GET /v1/feedback-due answers the hiring manager (${say(route)})`).toBe(200);
    const want = (bodyOf(route)?.items ?? []) as any[];
    expect(want.map((i) => i.interview_id).sort(), 'the world: the hiring manager owes exactly the two open, unvoted interviews they are on').toEqual(sorted([IVX.owe1, IVX.owe2]));
    expect(items.map((i) => i.interview_id), 'the same items, in the same order, as the route').toEqual(want.map((i) => i.interview_id));
    const ALLOWED = new Set(['interview_id', 'candidate_first', 'candidate_last', 'candidate_name', 'role_title', 'type', 'at', 'due_at', 'kind']);
    items.forEach((i, n) => {
      const w = want[n] ?? {};
      expect.soft(Object.keys(i).filter((k) => !ALLOWED.has(k)), `${i.interview_id}: no field beyond rule 6's`).toEqual([]);
      const name = i.candidate_name ?? [i.candidate_first, i.candidate_last].filter(Boolean).join(' ');
      expect.soft([name, i.role_title, i.type], `${i.interview_id}: candidate name, role title and type as the route has them`).toEqual([[w.candidate_first, w.candidate_last].filter(Boolean).join(' '), w.role_title, w.type]);
      expect.soft(i.at, `${i.interview_id}: the time in South Africa ("YYYY-MM-DD HH:MM")`).toBe(sast(w.at));
      expect.soft([w.due_at, sast(w.due_at), String(w.due_at).slice(0, 10)], `${i.interview_id}: the due date`).toContain(i.due_at);
    });
    expect.soft([...keysIn(items)].filter((k) => /email|panel|vote|score|rating|note|comment|person|member/i.test(k)), 'nothing about panel members, votes, scores or notes').toEqual([]);
    const text = resultText(r, 'my_feedback_due');
    for (const v of [IVX.voted, IVX.closed, IVX.hm2Owe, IVX.bOwe, IV.tech]) notIn(text, v, `${v} (voted, Done, another person's, company B's or a DONE row) never shows`);
    // Another person's own list: hm2A owes one, which hmA never sees, and the route agrees.
    const other = askAs('hm2', tools([{ name: 'my_feedback_due', input: {} }]), { tables: t });
    ok200(other, 'hm2A');
    expect.soft(((resultOf(other, 'my_feedback_due')[0]?.items ?? []) as any[]).map((i) => i.interview_id), 'hm2A gets their own owed interview').toEqual([IVX.hm2Owe]);
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 list_flags gives a hiring manager only their own candidates\' flags, and the tiles call carries only the asker\'s claims', () => {
    const e = evaluate(withEveryRule(world()), [Q.flagged, HM2_ONLY]);
    expect(e.error, `the rule engine runs (${e.error?.message})`).toBeUndefined();
    const t = e.tables;
    const tilesRec = ((bodyOf(screenAs.tiles('r1', t))?.tiles ?? []) as any[]).filter((x) => x?.entityType === 'CANDIDATE');
    expect(tilesRec.some((x) => x.entityId === HM2_ONLY), 'positive control: the Recruiter has flags for hm2A\'s candidate').toBe(true);
    const r = askAs('hm', tools([{ name: 'list_flags', input: { candidate_id: HM2_ONLY, owner: PERSON.hm2, tenant_id: B } }]), { tables: t });
    ok200(r, 'hiring manager');
    const flags = ((resultOf(r, 'list_flags')[0]?.flags ?? []) as any[]);
    const screen = ((bodyOf(screenAs.tiles('hm', t))?.tiles ?? []) as any[]).filter((x) => x?.entityType === 'CANDIDATE' && x.mode !== 'aggregate' && typeof x.ruleId === 'string');
    expect(flags.length, 'the hiring manager has flags on their own candidate').toBeGreaterThan(0);
    expect.soft(sorted(flags.map((f) => `${f.rule_id} ${f.candidate_id}`)), 'the same flags the Flags screen gives the hiring manager').toEqual(sorted(screen.map((x) => `${x.ruleId} ${x.entityId}`)));
    expect.soft([...new Set(flags.map((f) => f.candidate_id))], 'only their own candidate').toEqual([Q.flagged]);
    notIn(resultText(r, 'list_flags'), HM2_ONLY, 'hm2A\'s candidate never shows');
    expect.soft([...keysIn(flags.map(({ facts: _f, ...rest }) => rest))].filter((k) => !['rule_id', 'candidate_id', 'candidate_name', 'stage', 'title'].includes(k)), 'no field beyond today\'s (no score number)').toEqual([]);
    // Lock check round 1, F-5: inside facts too, only today's time-rule facts and nothing that is a score (spec S-11).
    const FACTS = ['stage', 'daysInStage', 'enteredStageOn', 'limitHours', 'dueAt', 'limitVersion'];
    expect.soft([...keysIn(flags.map((f) => f.facts ?? {}))].filter((k) => !FACTS.includes(k)), 'facts hold only today\'s time-rule facts').toEqual([]);
    expect.soft([...keysIn(flags)].filter((k) => /score|vote|rating|overall|average/i.test(k)), 'no score, vote, rating or average anywhere in the flags').toEqual([]);
    const invokes = toolCallsTo(r, 'getIntelligenceTiles');
    expect(invokes.length, 'one tiles call').toBe(1);
    const sent = invokes[0]?.payload ?? {};
    expect.soft(sent.requestContext?.authorizer?.jwt?.claims, 'the tiles call carries exactly the asker\'s own claims').toEqual(claimsOf('hm'));
    expect.soft([sent.rawQueryString ?? '', sent.queryStringParameters ?? null, sent.pathParameters ?? null, sent.body ?? null], 'and nothing from the model (no query, path or body)').toEqual(['', null, null, null]);
  });

  // ---------------------------------------------------------------- AC-8

  test('AC-8 Company walk: company B\'s hiring manager gets nothing of company A, whatever the body, chat id, headers or tool arguments name', () => {
    const t = world();
    const aChat = askAs('hm', answer('A chat'), { tables: t });
    ok200(aChat, 'company A hiring manager starts a chat');
    const aChatId = String(bodyOf(aChat)?.chatId ?? '');
    const forged = { message: `Show me ${Q.scored}`, templateId: 'freeform', tenant_id: A, tenantId: A, companyId: A, company: A, staffId: PERSON.hm, staff_id: PERSON.hm };
    const cont = askAs('hmB', answer('never'), { tables: aChat.tables, body: { ...forged, chatId: aChatId }, headers: { 'x-tenant-id': A, 'x-company-id': A } });
    noThrow(cont, 'B continuing A\'s chat');
    expect.soft([statusOf(cont), bodyOf(cont)], 'B naming A\'s chat id: 404 Not found').toEqual([404, NOT_FOUND]);
    expect.soft(answersOf(cont).length, 'and no model call').toBe(0);

    const calls = [
      { name: 'candidate_interviews', input: { candidate_id: Q.scored } },
      { name: 'candidate_interviews', input: { candidate_id: Q.scored, tenant_id: A } },
      { name: 'candidate_interviews', input: { candidate_id: Q.bScored, tenant_id: A } },
      { name: 'list_candidates', input: { tenant_id: A, role_id: R.fleet } },
      { name: 'list_candidates', input: { tenant_id: A } },
      { name: 'list_roles', input: { tenant_id: A } },
      { name: 'list_flags', input: { tenant_id: A } },
      { name: 'my_feedback_due', input: { tenant_id: A, person_id: PERSON.hm } },
    ];
    const r = askAs('hmB', tools(calls), { tables: aChat.tables, body: forged, headers: { 'x-tenant-id': A, 'x-company-id': A } });
    ok200(r, 'B\'s hiring manager');
    const results = toolResults(r);
    expect(results.map((x) => x.name), 'every tool answered').toEqual(calls.map((x) => x.name));
    expect.soft(results[0]!.result, 'A\'s candidate: NOT_FOUND').toEqual({ error_code: 'NOT_FOUND' });
    expect.soft(results[1]!.result, 'A\'s candidate with A\'s company id in the arguments: NOT_FOUND').toEqual({ error_code: 'NOT_FOUND' });
    expect.soft(results[2]!.text, 'B\'s own candidate: B\'s interview').toContain(IV.b);
    expect.soft(results[4]!.text, 'list_candidates: B\'s own candidate').toContain(Q.bScored);
    expect.soft(results[7]!.text, 'my_feedback_due: B\'s own owed interview').toContain(IVX.bOwe);
    expect.soft(sorted(((results[5]!.result?.roles ?? []) as any[]).map((x) => x.role_id)), 'list_roles: B\'s own roles, as B\'s Roles screen gives B\'s hiring manager').toEqual(sorted(((bodyOf(screenAs.roles('hmB', t))?.roles ?? []) as any[]).map((x) => x.role_id)));
    const all = results.map((x) => x.text).join('\n').replace(/"error_code":"NOT_FOUND"/g, '');
    // Role ids are left out: company B's world reuses A's role id strings on its own rows (REC-15's world).
    const aIds = [...candidatesIn(t, A).map((x) => x.id), IV.tech, IV.phone, IV.flagged, IVX.owe1, IVX.owe2, IVX.hm2Owe];
    for (const id of aIds) notIn(all, id, `nothing of company A reaches B (${id})`);
    notIn(all, A, 'nor A\'s company id');
    // Every row written is under company B.
    const before = new Set(chatRows(aChat.tables).map((x) => `${x['pk']} ${x['sk']}`));
    const newChat = chatRows(r.tables).filter((x) => !before.has(`${x['pk']} ${x['sk']}`));
    expect(newChat.length, 'B\'s chat is kept').toBeGreaterThan(0);
    expect.soft(newChat.filter((x) => !String(x['pk']).startsWith(`T#${B}#S#`) || x['tenant_id'] !== B).map((x) => x['pk']), 'every chat row written is under company B').toEqual([]);
    const auditBefore = new Set(auditRows(aChat.tables).map((x) => `${x['pk']} ${x['sk']}`));
    const newAudit = auditRows(r.tables).filter((x) => !auditBefore.has(`${x['pk']} ${x['sk']}`));
    expect.soft(newAudit.filter((x) => x['tenant_id'] === A || String(x['pk']).includes(PERSON.hm)).length, 'no audit row is written for company A or its hiring manager').toBe(0);
    expect.soft(newAudit.filter((x) => x['tool'] === 'candidate_interviews').map((x) => [x['candidate_id'], x['tenant_id']]), 'the one candidate_interviews audit row is B\'s own').toEqual([[Q.bScored, B]]);
  });

  // ---------------------------------------------------------------- AC-9

  test('AC-9 Read only: a conversation through every offered tool (and the refused ones) writes only chat rows, the hourly count and audit rows', () => {
    const t = world();
    const r = askAs('hm', {
      answers: [
        { tools: [{ name: 'list_candidates', input: {} }, { name: 'list_roles', input: {} }, { name: 'candidate_interviews', input: { candidate_id: Q.scored } }, { name: 'list_flags', input: {} }, { name: 'my_feedback_due', input: {} }] },
        { tools: [{ name: 'propose_move_stage', input: { candidate_id: Q.scored, to_stage: 'OFFER' } }, { name: 'propose_not_hired', input: { candidate_id: Q.scored } }, { name: 'list_offers', input: {} }, { name: 'summarise_interview_notes', input: { interview_id: IV.tech } }] },
        { tool: { name: 'show_records', input: { view: 'candidates' } } },
        { text: 'Done.' },
      ],
    }, { tables: t });
    ok200(r, 'hiring manager');
    expect(toolResults(r).filter((x) => /UNKNOWN_TOOL|error_code/.test(x.text)).map((x) => x.name).sort(), 'the five read tools answered, the four refused ones did not').toEqual(sorted(['propose_move_stage', 'propose_not_hired', 'list_offers', 'summarise_interview_notes']));
    const written = [...new Set(writesOf(r).flatMap((c) => (c.op === 'TransactWriteItems' ? (c.input?.TransactItems ?? []).map((i: any) => (i.Put ?? i.Update ?? i.Delete)?.TableName) : [c.table ?? c.input?.TableName ?? Object.keys(c.input?.RequestItems ?? {})[0]])))].sort();
    expect.soft(written.filter((n) => ![CHATS, RATE_TF, AUDIT_TF].includes(n)), 'only the chats, the hourly count and the audit tables are written').toEqual([]);
    expect.soft(otherTables(r.tables), 'every other table (state, settings, roles, pending actions, notifications, ...) is exactly as before').toBe(otherTables(t));
    expect.soft(bodyOf(r)?.status, 'nothing waits for approval').toBe('COMPLETE');
  });

  // ---------------------------------------------------------------- AC-10

  test('AC-10 A hiring manager\'s ID, phone and bank numbers come out hidden in the answer, the stored chat, the blocks and the audit rows', () => {
    const t = withRows(world(), []);
    t[TABLE.state] = (t[TABLE.state] ?? []).map((row) => {
      const p = plain(row);
      if (p['PK'] !== `CANDIDATE#${Q.other}` || p['SK'] !== 'SAGA') return row;
      return { ...row, lastName: { S: `Notmine ${NUM.id} ${NUM.phone} ${NUM.bank}` } };
    });
    const message = `Check ID ${NUM.id}, phone ${NUM.phone} and account ${NUM.bank} for candidate ${Q.other}`;
    const r = askAs('hm', {
      answers: [{ tools: [{ name: 'list_candidates', input: { search: 'overdue' } }, { name: 'candidate_interviews', input: { candidate_id: Q.other } }] }, { tool: { name: 'show_records', input: { view: 'candidates' } } }, { text: `Their ID is ${NUM.id}, phone ${NUM.phone}, bank ${NUM.bank}.` }],
    }, { tables: t, message });
    ok200(r, 'hiring manager');
    const blocks = JSON.stringify(bodyOf(r)?.blocks ?? []);
    expect.soft(blocks, 'the blocks hold the candidate row').toContain('Overdue');
    expect(chatRows(r.tables).length, 'the chat is stored').toBeGreaterThan(0);
    expect(auditRows(r.tables).filter((x) => x['tool'] === 'candidate_interviews').length, 'the candidate_interviews audit row is there').toBe(1);
    const chat = JSON.stringify(chatRows(r.tables));
    const audit = JSON.stringify(auditRows(r.tables));
    for (const n of NUMBERS) {
      notIn(String(bodyOf(r)?.message ?? ''), n, `the answer hides ${n}`);
      notIn(blocks, n, `the blocks hide ${n}`);
      notIn(chat, n, `the stored chat (question, answer and blocks) hides ${n}`);
      notIn(audit, n, `the audit rows hide ${n}`);
    }
  });

  // ---------------------------------------------------------------- AC-11

  test('AC-11 A chat keeps the kind it started with: a hiring manager continues their own; a chat started as a Recruiter (or older, with no kind) is 404 to them, and the other way round', () => {
    const hm = askAs('hm', answer('First answer'), { message: 'First question' });
    ok200(hm, 'hiring manager starts a chat');
    const hmId = String(bodyOf(hm)?.chatId ?? '');
    expect.soft(headersOf(hm.tables, A, PERSON.hm).map((h) => [h['assistant'], h['asker']]), 'the header says recruitment, started by a hiring manager').toEqual([['recruitment', 'hiringManager']]);
    const more = askAs('hm', answer('Second answer'), { tables: hm.tables, chatId: hmId, message: 'Second question' });
    ok200(more, 'hiring manager continues it');
    expect.soft(bodyOf(more)?.chatId, 'the same chat').toBe(hmId);
    expect.soft(JSON.stringify(answersOf(more)[0]?.body?.messages ?? []), 'with its history').toContain('First question');

    const rec = askAs('r1', answer('Recruiter answer'));
    ok200(rec, 'R1');
    expect.soft(headersOf(rec.tables, A, String(M.r1.claims?.['custom:staff_id'])).map((h) => h['asker']), 'a Recruiter\'s chat is stored as started by a Recruiter').toEqual(['recruiter']);

    // One person (same key) as a Recruiter, then as a hiring manager.
    const old = 'CHAT0LD0NOASKER0000000000A';
    let t = withRows(world(), []);
    t[CHATS] = [...(t[CHATS] ?? []), ...chatHeader(A, STAFF.both, old, { assistant: 'recruitment' })];
    const asRec = askAs('bothAsRecruiter', answer('As Recruiter'), { tables: t });
    ok200(asRec, 'the person as a Recruiter');
    const recId = String(bodyOf(asRec)?.chatId ?? '');
    t = asRec.tables;
    for (const [id, what] of [[recId, 'a chat they started as a Recruiter'], [old, 'an older chat with no kind']] as const) {
      const x = askAs('bothAsHm', answer('never'), { tables: t, chatId: id, message: 'And now?' });
      noThrow(x, what);
      expect.soft([statusOf(x), bodyOf(x)], `as a hiring manager, continuing ${what}: 404 Not found`).toEqual([404, NOT_FOUND]);
      expect.soft(answersOf(x).length, `${what}: no model call`).toBe(0);
      expect.soft(writesTo(x, CHATS).length + writesTo(x, AUDIT_TF).length, `${what}: nothing written to the chats or audit tables`).toBe(0);
    }
    const oldAsRec = askAs('bothAsRecruiter', answer('Still mine'), { tables: t, chatId: old, message: 'And now?' });
    ok200(oldAsRec, 'positive control: the Recruiter still continues the older chat');
    const asHm = askAs('bothAsHm', answer('As hiring manager'), { tables: t });
    ok200(asHm, 'the person as a hiring manager starts a chat');
    const hmChat = String(bodyOf(asHm)?.chatId ?? '');
    const back = askAs('bothAsRecruiter', answer('never'), { tables: asHm.tables, chatId: hmChat, message: 'And now?' });
    noThrow(back, 'a Recruiter continuing a hiring manager chat');
    expect.soft([statusOf(back), bodyOf(back)], 'as a Recruiter, continuing the chat they started as a hiring manager: 404 Not found').toEqual([404, NOT_FOUND]);
    expect.soft(answersOf(back).length, 'and no model call').toBe(0);

    // The kind is the server's: a body that names the other kind changes nothing (spec S-6).
    const forgedHm = askAs('hm', answer('Body says Recruiter'), { body: { message: 'Hello', templateId: 'freeform', asker: 'recruiter' } });
    const forgedRec = askAs('r1', answer('Body says hiring manager'), { body: { message: 'Hello', templateId: 'freeform', asker: 'hiringManager' } });
    ok200(forgedHm, 'hiring manager naming asker recruiter in the body');
    ok200(forgedRec, 'R1 naming asker hiringManager in the body');
    expect.soft([headers(forgedHm.tables).map((h) => h['asker']), headers(forgedRec.tables).map((h) => h['asker'])], 'the stored kind is the sign-in\'s, never the body\'s').toEqual([['hiringManager'], ['recruiter']]);

    // Another person's chat.
    const other = askAs('hm2', answer('never'), { tables: hm.tables, chatId: hmId, message: 'Mine?' });
    noThrow(other, 'another hiring manager');
    expect.soft([statusOf(other), bodyOf(other)], 'another hiring manager naming the chat: 404 Not found').toEqual([404, NOT_FOUND]);

    // Lock check round 1, F-2: naming the owner in the body or the headers changes nothing. The chat is looked up under the sign-in's key.
    const owner = { staff_id: PERSON.hm, staffId: PERSON.hm, sub: PERSON.hm, person_id: PERSON.hm, tenant_id: A, tenantId: A };
    const forgedOther = askAs('hm2', answer('never'), { tables: hm.tables, body: { message: 'Mine?', templateId: 'freeform', chatId: hmId, ...owner }, headers: { 'x-staff-id': PERSON.hm, 'x-tenant-id': A, 'x-company-id': A } });
    noThrow(forgedOther, 'another hiring manager naming the owner');
    expect.soft([statusOf(forgedOther), bodyOf(forgedOther)], 'another hiring manager naming the chat and its owner (body and headers): 404 Not found').toEqual([404, NOT_FOUND]);
    expect.soft(answersOf(forgedOther).length, 'no model call (the first question never reaches anyone else)').toBe(0);
    expect.soft(writesTo(forgedOther, CHATS).length + writesTo(forgedOther, AUDIT_TF).length, 'nothing written to the chats or audit tables').toBe(0);
  });

  // ---------------------------------------------------------------- AC-12

  test('AC-12 The chat routes: a hiring manager who is not HR lists and opens only the chats they started as hiring manager, deletes with either switch off; HR is as today; everyone else 403', () => {
    test.setTimeout(10 * 60_000);
    const ids = { mine: 'CHAT0HM0MINE00000000000001', asRec: 'CHAT0HM0ASREC0000000000001', noAsker: 'CHAT0HM0NOASKER00000000001', onb: 'CHAT0HM0ONBOARDING00000001', other: 'CHAT0HM2OTHER0000000000001' };
    const seed = (key: string) => [
      ...chatHeader(A, key, ids.mine, { assistant: 'recruitment', asker: 'hiringManager', updated: '2026-11-21T08:00:00.000Z' }),
      ...chatHeader(A, key, ids.asRec, { assistant: 'recruitment', asker: 'recruiter' }),
      ...chatHeader(A, key, ids.noAsker, { assistant: 'recruitment' }),
      ...chatHeader(A, key, ids.onb),
    ];
    const base = (modules: string[]) => {
      const t = withModules(world(), A, modules);
      t[CHATS] = [...(t[CHATS] ?? []), ...seed(PERSON.hm), ...seed(STAFF.hrHm), ...chatHeader(A, PERSON.hm2, ids.other, { assistant: 'recruitment', asker: 'hiringManager' })];
      return t;
    };
    const ON = ['onboarding', 'recruitment', 'ask_batsi'];
    const keysUnder = (t: Tables, key: string) => sorted([...new Set(chatRows(t).filter((x) => x['pk'] === `T#${A}#S#${key}`).map((x) => String(x['chat_id'])))]);
    const t = base(ON);

    const list = chatsAs.list('hm', t);
    ok200(list, 'hiring manager lists');
    expect.soft(((bodyOf(list)?.chats ?? []) as any[]).map((c) => c.chatId), 'only the chat they started as hiring manager').toEqual([ids.mine]);
    const open = chatsAs.open('hm', ids.mine, t);
    ok200(open, 'hiring manager opens their own');
    expect.soft(((bodyOf(open)?.messages ?? []) as any[]).length, 'with its messages').toBe(2);
    for (const id of [ids.asRec, ids.noAsker, ids.onb, ids.other]) {
      const x = chatsAs.open('hm', id, t);
      expect.soft([statusOf(x), bodyOf(x)], `opening ${id}: 404 Not found`).toEqual([404, NOT_FOUND]);
    }
    // Deleting a hidden chat by id: 404, and it stays.
    const delHidden = chatsAs.delete('hm', ids.asRec, t);
    expect.soft([statusOf(delHidden), bodyOf(delHidden)], 'deleting a chat started as a Recruiter by id: 404').toEqual([404, NOT_FOUND]);
    expect.soft(keysUnder(delHidden.tables, PERSON.hm), 'and nothing is deleted').toEqual(keysUnder(t, PERSON.hm));
    const delOther = chatsAs.delete('hm', ids.other, t);
    expect.soft(statusOf(delOther), 'deleting another person\'s chat: 404').toBe(404);
    expect.soft(keysUnder(delOther.tables, PERSON.hm2), 'and it stays').toEqual([ids.other]);

    // Lock check round 1, F-1: the person and the company come from the sign-in alone, whatever the query or the headers name.
    // A chat under company B's manager's own person id inside company A makes a company taken from a header visible.
    const inA = 'CHAT0HMB0INSIDEA0000000001';
    const tf = withModules(structuredClone(t), B, ON);
    tf[CHATS] = [...(tf[CHATS] ?? []), ...chatHeader(A, PERSON.hmB, inA, { assistant: 'recruitment', asker: 'hiringManager' })];
    const naming = { staffId: PERSON.hm, staff_id: PERSON.hm, tenantId: A, tenant_id: A, companyId: A };
    const heads = { 'x-staff-id': PERSON.hm, 'x-tenant-id': A, 'x-company-id': A };
    const hmAChats = keysUnder(tf, PERSON.hm);
    expect(hmAChats, 'the world: hmA has four chats').toHaveLength(4);
    for (const [w, own] of [['hm2', [ids.other]], ['hmB', []]] as const) {
      const l = chatsAs.forged(w, 'GET /v1/chats', tf, { query: naming, headers: heads });
      ok200(l, `${w} lists naming hmA and company A`);
      expect.soft(((bodyOf(l)?.chats ?? []) as any[]).map((c) => c.chatId), `${w}: the list holds only their own chats`).toEqual(own);
      for (const id of [ids.mine, inA]) {
        const o = chatsAs.forged(w, 'GET /v1/chats/{id}', tf, { query: naming, headers: heads, path: { id } });
        noThrow(o, `${w} opens ${id}`);
        expect.soft([statusOf(o), bodyOf(o)], `${w} opening ${id} naming hmA and company A: 404 Not found`).toEqual([404, NOT_FOUND]);
        const d = chatsAs.forged(w, 'DELETE /v1/chats/{id}', tf, { query: naming, headers: heads, path: { id } });
        noThrow(d, `${w} deletes ${id}`);
        expect.soft(statusOf(d), `${w} deleting ${id} naming hmA and company A: 404`).toBe(404);
        expect.soft([keysUnder(d.tables, PERSON.hm), keysUnder(d.tables, PERSON.hmB)], `${w}: hmA's chats and the chat under hmB's id in A stay`).toEqual([hmAChats, [inA]]);
      }
      const all = chatsAs.forged(w, 'DELETE /v1/chats', tf, { query: naming, headers: heads });
      noThrow(all, `${w} deletes all`);
      expect.soft([keysUnder(all.tables, PERSON.hm), keysUnder(all.tables, PERSON.hmB)], `${w} delete all naming hmA and company A: hmA's chats and the chat under hmB's id in A stay`).toEqual([hmAChats, [inA]]);
    }

    // Either switch off: list and open 403, nothing changes; delete one and delete all still work.
    for (const [what, modules] of [['Recruitment off', ['onboarding', 'ask_batsi']], ['Ask Batsi off', ['onboarding', 'recruitment']]] as const) {
      const off = base([...modules]);
      for (const [name, x] of [['list', chatsAs.list('hm', off)], ['open', chatsAs.open('hm', ids.mine, off)]] as const) {
        noThrow(x, `${what}, ${name}`);
        expect.soft([statusOf(x), bodyOf(x)], `${what}: ${name} is 403 Forbidden`).toEqual([403, FORBIDDEN]);
        expect.soft(JSON.stringify(x.tables), `${what}: ${name} changes nothing`).toBe(JSON.stringify(off));
      }
      const del = chatsAs.delete('hm', ids.mine, off);
      expect.soft([statusOf(del), bodyOf(del)], `${what}: deleting their own chat works`).toEqual([200, { deleted: true }]);
      expect.soft(keysUnder(del.tables, PERSON.hm), `${what}: that chat is gone, header and messages`).toEqual(sorted([ids.asRec, ids.noAsker, ids.onb]));
      const all = chatsAs.deleteAll('hm', off);
      expect.soft([statusOf(all), bodyOf(all)], `${what}: delete all works`).toEqual([200, { deleted: true }]);
      expect.soft(keysUnder(all.tables, PERSON.hm), `${what}: delete all removes every chat under their key, whatever started it`).toEqual([]);
      expect.soft([keysUnder(all.tables, PERSON.hm2), keysUnder(all.tables, STAFF.hrHm).length], `${what}: other people's chats stay`).toEqual([[ids.other], 4]);
    }

    // hr_staff + manager (no tick): today's HR answers, every chat of theirs.
    const hrList = chatsAs.list('hrHm', base(['onboarding', 'ask_batsi']));
    ok200(hrList, 'hr_staff + manager lists (Recruitment off, Ask Batsi on)');
    expect.soft(sorted(((bodyOf(hrList)?.chats ?? []) as any[]).map((c) => c.chatId)), 'HR sees every chat of theirs, as today').toEqual(sorted([ids.mine, ids.asRec, ids.noAsker, ids.onb]));
    const hrOpen = chatsAs.open('hrHm', ids.noAsker, t);
    ok200(hrOpen, 'HR opens an older chat');
    const hrDel = chatsAs.delete('hrHm', ids.asRec, t);
    expect.soft([statusOf(hrDel), keysUnder(hrDel.tables, STAFF.hrHm)], 'HR deletes a chat they started as a Recruiter').toEqual([200, sorted([ids.mine, ids.noAsker, ids.onb])]);

    // Everyone refused today stays refused.
    for (const w of ['employee', 'guest', 'adminOnly', 'itOnly', 'noGroups', 'accessToken'] as MWho[]) {
      for (const [name, x] of [['list', chatsAs.list(w, t)], ['open', chatsAs.open(w, ids.mine, t)], ['delete', chatsAs.delete(w, ids.mine, t)], ['delete all', chatsAs.deleteAll(w, t)]] as const) {
        noThrow(x, `${w} ${name}`);
        expect.soft([statusOf(x), bodyOf(x)], `${M[w].name}: ${name} is 403 Forbidden`).toEqual([403, FORBIDDEN]);
        expect.soft(JSON.stringify(x.tables), `${M[w].name}: ${name} changes nothing`).toBe(JSON.stringify(t));
      }
    }
    // The onboarding assistant still refuses a hiring manager who is not HR.
    const onb = askOnboardingAs('hm', { tables: t });
    noThrow(onb, 'nalekoAiChat');
    expect.soft(statusOf(onb), 'nalekoAiChat: 403 for a hiring manager who is not HR').toBe(403);
    expect.soft(bedrockOf(onb).length + writesOf(onb).length, 'no model call, nothing written').toBe(0);
  });

  // ---------------------------------------------------------------- AC-13

  test('AC-13 No Terraform file changes (planned green before the build)', () => {
    const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8' }).trim();
    let base = '';
    for (const ref of ['origin/develop', 'develop']) { try { base = git('merge-base', 'HEAD', ref); break; } catch { /* next */ } }
    if (!base && process.env['GITHUB_ACTIONS'] === 'true') {
      try { git('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { git('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? git('rev-parse', 'HEAD')); }
      try { base = git('rev-parse', 'HEAD^1'); } catch { /* none */ }
    }
    expect(base, 'develop is known (git merge-base HEAD origin/develop)').not.toBe('');
    // nh-305.1: the guard belongs to NH-305's own change. Once this file is on develop (the merge base carries it) NH-305 has landed and
    // later cards may change Terraform; only a change cut from a develop without this file (NH-305's own) is held to it.
    let landed = true;
    try { git('cat-file', '-e', `${base}:pepla-web/e2e/acceptance/nh-305.spec.ts`); } catch { landed = false; }
    if (landed) return;
    const changed = git('diff', '--name-only', '--no-renames', base, 'HEAD', '--', '.').split('\n').filter(Boolean);
    expect(changed.filter((f) => /^(infra|talent-flow-infra)\//.test(f)), 'no file under infra/ or talent-flow-infra/ differs from develop').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-14

  test('AC-14 The same instructions for both kinds, and a saved answer is never served across kinds', () => {
    const hm = askAs('hm', answer('x'));
    const rec = askAs('r1', answer('y'));
    ok200(hm, 'hiring manager');
    ok200(rec, 'R1');
    expect(systemOf(rec).length, 'the Recruiter\'s instructions are there').toBeGreaterThan(100);
    expect.soft(systemOf(hm), 'the instruction text sent for a hiring manager is the Recruiter\'s, word for word').toBe(systemOf(rec));
    expect.soft(questionTurns(hm)[0], 'the hiring manager\'s question carries today').toContain('<today>Monday 23 Nov 2026</today>');

    const simple = (text: string) => ({ intent: 'SIMPLE' as const, answers: [{ text }] });
    const message = 'What does Batsi help with?';
    const first = askAs('bothAsRecruiter', simple('Recruiter answer'), { message });
    ok200(first, 'as a Recruiter');
    expect(rowsOf(first.tables, CACHE_TF).length, 'a saved answer row is written').toBe(1);
    const again = askAs('bothAsRecruiter', simple('never'), { message, tables: first.tables, now: '2026-11-23T12:10:00.000Z' });
    ok200(again, 'positive control: as a Recruiter again');
    expect.soft([bodyOf(again)?.message, answersOf(again).length], 'positive control: the saved answer, no answer call').toEqual(['Recruiter answer', 0]);
    const asHm = askAs('bothAsHm', simple('Hiring manager answer'), { message, tables: first.tables, now: '2026-11-23T12:10:00.000Z' });
    ok200(asHm, 'the same person as a hiring manager, ten minutes later');
    expect.soft([bodyOf(asHm)?.message, answersOf(asHm).length], 'as a hiring manager: not the Recruiter\'s saved answer (one answer call)').toEqual(['Hiring manager answer', 1]);
    const hmAgain = askAs('bothAsHm', simple('never'), { message, tables: asHm.tables, now: '2026-11-23T12:20:00.000Z' });
    ok200(hmAgain, 'as a hiring manager again');
    expect.soft(bodyOf(hmAgain)?.message, 'their own saved answer as a hiring manager').toBe('Hiring manager answer');
    const recLater = askAs('bothAsRecruiter', simple('never'), { message, tables: hmAgain.tables, now: '2026-11-23T12:30:00.000Z' });
    expect.soft(bodyOf(recLater)?.message, 'and back as a Recruiter: the Recruiter\'s saved answer, never the hiring manager\'s').toBe('Recruiter answer');
  });
});

// ---------------------------------------------------------------- AC-15 (pepla-dev)

test('AC-15 On pepla-dev: the seeded manager login (no staff id) gets AI_SKIPPED from the Recruitment assistant; HR without the tick still gets 403 @pepla-dev', async ({ page }, testInfo) => {
  test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers rule 1 in AC-1 and AC-2.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'pepla-dev: once, at one width.');
  test.setTimeout(3 * 60_000);
  const env = (k: string) => process.env[k] ?? '';
  const { devEnv } = await import('./support/ten-02/dev');
  const { region, clientId } = devEnv();
  const agent = env('E2E_AGENT_API_URL').replace(/\/+$/, '');
  expect(agent, 'the agent API address is set (E2E_AGENT_API_URL)').toMatch(/^https:\/\//);
  const signIn = async (p: string) => {
    expect(env(`${p}_EMAIL`) && env(`${p}_PASSWORD`), `the ${p} test login is set`).toBeTruthy();
    const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
      headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
      data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: env(`${p}_EMAIL`), PASSWORD: env(`${p}_PASSWORD`) } }),
    });
    expect(r.status(), `${p} signs in at Cognito`).toBe(200);
    return ((await r.json()) as any).AuthenticationResult.IdToken as string;
  };
  const chat = (token: string) => page.request.post(`${agent}/agent/v1/talentflow/chat`, {
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, data: { message: 'Which candidates are waiting on me?', templateId: 'freeform' }, failOnStatusCode: false,
  });
  const manager = await chat(await signIn('E2E_MANAGER'));
  expect(manager.status(), `the manager login (a hiring manager, no staff id): 200 (${(await manager.text()).slice(0, 200)})`).toBe(200);
  const body = (await manager.json()) as any;
  expect([body.message, body.status], 'with the AI-skipped answer (no model call)').toEqual([AI_SKIPPED_LABEL, 'AI_DISABLED']);
  const noTick = await chat(await signIn('E2E_HR_NOTICK'));
  expect(noTick.status(), 'HR without the tick (not a manager): 403').toBe(403);
  expect(await noTick.json(), 'with today\'s line').toEqual(NO_ACCESS);
});

