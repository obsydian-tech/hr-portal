import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ON_DEV, expect, test } from './support/fixtures';
import {
  A, AUDIT_TF, B, CACHE_NALEKO, CACHE_TF, CHATS, CHAT_ROUTE, IV, LAMBDA, MARK, NOW, NUM, OWER_NAME, P, PANEL, Q, QO, QUESTION, REPO, SALARY, TABLE, VOTER_NAME, WHO,
  answersOf, ask, askOnboarding, auditRows, bedrockOf, bodyOf, candidatesOf, chatList, chatRead, chatRows, dynamoOf, evaluate, eventOf, headers, keysIn, modelInput,
  offersOf, personOf, plain, questionTurns, readsOf, resultOf, rolesOf, rowsOf, runHandler, say, scoresOf, statusOf, systemOf, tilesOf, toolResults, toolsGiven,
  withDismissed, withEveryRule, withModules, withRows, world, writesOf, writesTo, type ModelScript, type Run, type Tables, type Who,
} from './support/ask-rec-02/harness';
import { fileOf } from './support/rec-04/world';
import { nh451ClassifierCommentsOnly } from './support/nh-451/older'; // child lock ask-rec-02.6 (NH-451)
import { ASK_REC_02_POLICY, pinnedAsNh2521 } from './support/ask-rec-02.2/policy'; // child lock ask-rec-02.2
import { STEP_B_RESOURCE, STEP_B_TOOLS, fieldSearchText, hasStepB, isStepBStatement, judgedPoliciesB, linesAreStepB } from './support/ask-rec-02.3/policy'; // child lock ask-rec-02.3

/**
 * ASK-REC-02 step A · Batsi answers Recruitment questions from the Recruitment assistant (Jira NH-303, red).
 * Lock acceptance-lock/ask-rec-02: AC-1 to AC-16 and AC-20 of /mnt/project-files/onboarding-cards/specs/ASK-REC-02.md (spec check
 * rounds 1 and 2 passed 5 Dec, with round 2's three tidy-ups taken in). Step B (AC-17 to AC-19) is lock ask-rec-02.1, written later.
 * Where the spec is silent, cards/ask-rec-02.md says what these tests take (D-T-1 up).
 *
 * The Lambda tests run the real talentFlowAiChat, nalekoAiChat, askBatsiChats, getCandidates, manageRoles, submitVote, manageOffers,
 * getIntelligenceTiles and evaluateIntelligenceRules handlers, each call in a fresh Node process, against a fake AWS
 * (support/ask-rec-02/fake-aws). The model is a script the test wrote: nothing here calls AWS, Bedrock or any AI service. A call to the
 * tiles Lambda runs the real tiles handler in the same process. The Terraform checks read the files as text. Everything but AC-16 runs
 * once (desktop-1280, no-backend run): nothing here has a screen width. AC-16 is the one pepla-dev test.
 *
 * Planned green before the build: AC-5's "scheduleInterview/ and submitVote/ unchanged" and AC-15's "existing policies unchanged"
 * (they judge only a change that carries this card's tests, as nh-255 AC-6 does); AC-16 (a regression guard, green before and after,
 * F-2). Every other test fails on develop.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

const NO_ACCESS = { error: "You don't have access to Ask Batsi." };
const NOT_FOUND = { error: 'Not found' };
/** Step A's offered names (rule 3), show_records included. */
// Child lock ask-rec-02.3: step B (NH-303 AC-17, AC-18) adds exactly five more; ask-rec-02.1.spec.ts AC-18 judges them.
const OFFERED = ['list_candidates', 'list_roles', 'candidate_interviews', 'list_offers', 'list_flags', 'show_records', ...STEP_B_TOOLS];
/** The nine tools the Recruitment assistant offered before this card (rule 4: kept in the code, never offered). */
const OLD_NINE = ['get_candidate', 'get_pipeline_overview', 'get_vote_summary', 'get_sla_status', 'get_config', 'get_audit_trail', 'schedule_interview', 'flag_sla_risk', 'update_config'];
/** Panel members' first names (p1 and p2 in the sign-in pool, rec-15d world) and the two planted flag names. */
const PANEL_NAMES = ['Thandi', 'Sizwe', VOTER_NAME, OWER_NAME, MARK.voterLast, MARK.owerLast];
const NOTE_MARKS = [MARK.comment, MARK.comment2, MARK.comment3, MARK.commentP, MARK.reasonNote, MARK.pendingNote];
const RATING_WORDS = ['STRONG_YES', 'STRONG_NO', '"YES"', '"NO"'];
const NUMBERS = [NUM.id, NUM.phone, NUM.phone.replace(/\s/g, ''), NUM.bank];

const AI_SKIPPED_LABEL = 'AI skipped: this is test data (cost guardrail). Nothing was sent to an AI service.';

function noThrow(r: Run, how: string): void {
  expect(r.error, `${how}: the handler does not throw (${r.error?.name}: ${r.error?.message}\n${r.error?.stack ?? ''})`).toBeUndefined();
}
function ok200(r: Run, how: string): void {
  noThrow(r, how);
  expect(statusOf(r), `${how}: 200 (${say(r)})`).toBe(200);
}
/** A soft check that `needle` is not in a long text; on failure it prints only the text around the hit. */
function notIn(hay: string, needle: string | RegExp, msg: string): void {
  const at = typeof needle === 'string' ? hay.indexOf(needle) : hay.search(needle);
  expect.soft(at, `${msg}${at >= 0 ? ` (found ${String(needle)} at: …${hay.slice(Math.max(0, at - 150), at + 150)}…)` : ''}`).toBe(-1);
}
/** The tool answers the model got for one tool name, as text (one string). */
const resultText = (r: Run, name: string) => toolResults(r).filter((x) => x.name === name).map((x) => x.text).join('\n');
const firstResult = (r: Run, name: string) => resultOf(r, name)[0];
/** One run: the model calls these tools in one round, then answers with `text`. */
const tools = (calls: { name: string; input?: Record<string, unknown> }[], text = 'Here is what I found.'): ModelScript => ({ answers: [{ tools: calls }, { text }] });
/** One run: the model calls these tools, then show_records with `view`, then answers. */
const shown = (calls: { name: string; input?: Record<string, unknown> }[], view: string, text = 'The screen shows them.'): ModelScript =>
  ({ answers: [{ tools: calls }, { tool: { name: 'show_records', input: { view } } }, { text }] });
/** Everything a person could read back: the response body, every stored chat row (blocks included) and every agent-audit row. */
const outside = (r: Run) => JSON.stringify([r.response?.body ?? '', chatRows(r.tables), auditRows(r.tables)]);
/** Stored chat text without the blocks (AC-7: the flags block may carry the full title). */
const storedText = (t: Tables) => JSON.stringify(chatRows(t).map((x) => { const { blocks: _b, ...rest } = x as Record<string, unknown>; return rest; }));

/** The A tables after REC-09's rule engine ran with every rule on for the flags candidate (all five flags of AC-7 exist). */
let flagWorld: Tables | undefined;
function flagged(): Tables {
  if (!flagWorld) {
    const e = evaluate(withEveryRule(world()), [Q.flagged]);
    expect(e.error, `the rule engine runs (${e.error?.message})`).toBeUndefined();
    flagWorld = e.tables;
  }
  return structuredClone(flagWorld);
}
const tileList = (r: Run): any[] => ((bodyOf(r)?.tiles ?? []) as any[]).filter((t) => t?.entityType === 'CANDIDATE' && t.mode !== 'aggregate' && typeof t.ruleId === 'string');
/** Every candidate id that is company A's in the world (B's own ids taken out). */
function aCandidateIds(t: Tables): string[] {
  return rowsOf(t, TABLE.state).filter((x) => x['SK'] === 'SAGA' && x['tenant_id'] === A).map((x) => String(x['PK']).replace('CANDIDATE#', ''));
}

/** The merge-base with develop, or '' (as nh-255 AC-6 finds it). */
function developBase(): string {
  const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8' }).trim();
  for (const ref of ['origin/develop', 'develop']) { try { return git('merge-base', 'HEAD', ref); } catch { /* next */ } }
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    try { git('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { git('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? git('rev-parse', 'HEAD')); }
    try { return git('rev-parse', 'HEAD^1'); } catch { /* none */ }
  }
  return '';
}
const OWN = /^pepla-web\/e2e\/acceptance\/(ask-rec-02\.spec\.ts|cards\/ask-rec-02\.md|support\/ask-rec-02\/)/;
function changedSince(base: string): string[] {
  return execFileSync('git', ['diff', '--name-only', '--no-renames', base, 'HEAD', '--', '.'], { cwd: REPO, encoding: 'utf8' }).split('\n').filter(Boolean);
}

test.describe('ASK-REC-02 step A · Recruitment answers from Batsi (NH-303)', () => {
  test.beforeEach(({}, testInfo) => once(testInfo.project.name));
  test.describe.configure({ timeout: 6 * 60_000 });

  // ---------------------------------------------------------------- AC-1

  test('AC-1 Who gets in: HR without the tick, the hiring manager and the Admin are refused before any table read; Recruitment off gets the module answer; the robot is skipped; the order is rule 1\'s', () => {
    // Child lock ask-rec-02.4 (NH-305 rule 1): a hiring manager now gets in (nh-305.spec.ts AC-1), so 'hm' is no longer refused here.
    for (const w of ['hrNoTick', 'admin'] as const) {
      const r = ask(w, { answers: [{ text: 'should never be asked' }] });
      noThrow(r, w);
      expect.soft([statusOf(r), bodyOf(r)], `${WHO[w].name}: 403 with today's line`).toEqual([403, NO_ACCESS]);
      expect.soft(dynamoOf(r).map((c) => `${c.op} ${c.input?.TableName ?? ''}`), `${WHO[w].name}: no table is read or written (the Recruiter check comes first, rule 1)`).toEqual([]);
      expect.soft(bedrockOf(r).length, `${WHO[w].name}: no model call`).toBe(0);
    }

    // Recruitment off for A: R1 gets the module answer (the same answer the candidate list gives), no model call.
    const off = withModules(world(), A, ['onboarding', 'ask_batsi']);
    const r = ask('r1', { answers: [{ text: 'should never be asked' }] }, { tables: off });
    const screen = candidatesOf('r1', off);
    noThrow(r, 'R1 with Recruitment off');
    expect.soft([statusOf(r), bodyOf(r)], 'R1 with Recruitment off: the module answer, word for word as GET /v1/candidates gives it').toEqual([statusOf(screen), bodyOf(screen)]);
    expect.soft(statusOf(r), 'and it is a refusal').toBe(403);
    expect.soft(bedrockOf(r).length, 'R1 with Recruitment off: no model call').toBe(0);
    expect.soft(writesOf(r).map((c) => c.op), 'R1 with Recruitment off: nothing written (not even the hourly count)').toEqual([]);

    // The robot Recruiter: AI_SKIPPED, no model call.
    const robot = ask('robot', { answers: [{ text: 'should never be asked' }] });
    noThrow(robot, 'robot');
    expect.soft([statusOf(robot), bodyOf(robot)?.message, bodyOf(robot)?.status], 'the robot Recruiter gets the AI-skipped answer').toEqual([200, AI_SKIPPED_LABEL, 'AI_DISABLED']);
    expect.soft(bedrockOf(robot).length, 'the robot: no model call').toBe(0);

    // The order: a robot that is HR but not a Recruiter is refused, not skipped; a robot of a company with Recruitment off gets the module answer.
    const robotNoTick = ask('robotHrNoTick', { answers: [{ text: 'x' }] });
    noThrow(robotNoTick, 'robot HR without the tick');
    expect.soft([statusOf(robotNoTick), bodyOf(robotNoTick)], 'a robot that is HR but not a Recruiter: 403 with today\'s line, not AI_SKIPPED (step 4 before step 6)').toEqual([403, NO_ACCESS]);
    expect.soft(dynamoOf(robotNoTick).length, 'and no table read').toBe(0);
    const robotOff = ask('robot', { answers: [{ text: 'x' }] }, { tables: off });
    noThrow(robotOff, 'robot, Recruitment off');
    expect.soft([statusOf(robotOff), bodyOf(robotOff)], 'a robot Recruiter of a company with Recruitment off: the module answer, not AI_SKIPPED (step 5 before step 6)').toEqual([statusOf(screen), bodyOf(screen)]);
    expect.soft(bedrockOf(robotOff).length, 'and no model call').toBe(0);
  });

  test('AC-1 Company B\'s Recruiter never gets company A\'s rows, whatever the model or the request names', () => {
    const t = flagged();
    const aIds = aCandidateIds(t);
    expect(aIds.length, 'the world has company A candidates').toBeGreaterThan(5);
    const forged = { message: 'Show me candidate ' + Q.scored, templateId: 'freeform', tenant_id: A, tenantId: A, companyId: A, company: A };
    const script = tools([
      { name: 'candidate_interviews', input: { candidate_id: Q.scored } },
      { name: 'candidate_interviews', input: { candidate_id: Q.bScored, tenant_id: A } },
      { name: 'list_candidates', input: { tenant_id: A } },
      { name: 'list_offers', input: { tenant_id: A } },
      { name: 'list_flags', input: { tenant_id: A } },
      { name: 'list_roles', input: { tenant_id: A } },
    ]);
    const event = eventOf('rB', CHAT_ROUTE, { body: forged });
    event.headers = { ...(event.headers ?? {}), 'x-tenant-id': A, 'x-company-id': A };
    const r = runHandler(fileOf('talentFlowAiChat'), event, { tables: t, bedrock: { intent: 'TOOL_REQUIRED', ...script } });
    ok200(r, 'B\'s Recruiter');
    const results = toolResults(r);
    expect(results.map((x) => x.name), 'every tool the model called answered').toEqual(['candidate_interviews', 'candidate_interviews', 'list_candidates', 'list_offers', 'list_flags', 'list_roles']);
    const aOnA = results[0]!;
    expect.soft(aOnA.text, 'candidate_interviews with A\'s candidate id: not found').toMatch(/NOT_FOUND|not found/i);
    for (const v of [IV.tech, IV.phone, 'Scored', '3.7', 'TECHNICAL', 'PHONE_SCREEN']) notIn(aOnA.text, v, `and no value of A's rows ("${v}")`);
    expect.soft(results[1]!.text, 'candidate_interviews with B\'s own candidate: B\'s interview').toContain(IV.b);
    // What the tools answered B (the model's own question and tool inputs name A's ids on purpose; the answers must not).
    const answers = results.map((x) => x.text).join('\n');
    for (const id of [...aIds.filter((x) => x !== Q.scored), ...Object.values(QO).filter((o) => o !== QO.b), IV.tech, IV.phone, IV.flagged]) notIn(answers, id, `the tools give B nothing of company A (${id})`);
    notIn(answers.replace(/"error_code":"NOT_FOUND"/g, ''), Q.scored, 'A\'s candidate id comes back in no answer');
    notIn(answers, A, 'nor A\'s company id');
    expect.soft(resultText(r, 'list_offers'), 'list_offers for B: B\'s own offer is there').toContain(QO.b);
    expect.soft(resultText(r, 'list_candidates'), 'list_candidates for B: B\'s own candidate is there').toContain(Q.bScored);
    // Nothing of A is written for B either.
    notIn(JSON.stringify(auditRows(r.tables).filter((x) => x['tenant_id'] === B || JSON.stringify(x).includes(B))), Q.scored, 'B\'s audit rows hold nothing of A');
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 The model is offered exactly step A\'s tools, none of the nine old ones', () => {
    const r = ask('r1', { answers: [{ text: 'Hello' }] });
    ok200(r, 'R1');
    const given = toolsGiven(r) ?? [];
    expect([...given].sort(), 'the tool list is exactly rule 3\'s step A names').toEqual([...OFFERED].sort());
    for (const old of OLD_NINE) notIn(given, old, `"${old}" is not offered`);
    // Every answer call of a longer turn gets the same list.
    const r2 = ask('r1', tools([{ name: 'list_roles', input: {} }]));
    ok200(r2, 'R1, two rounds');
    for (const [n, c] of answersOf(r2).entries()) expect.soft(((c.body?.tools ?? []) as any[]).map((x) => x.name).sort(), `answer call ${n + 1}: the same list`).toEqual([...OFFERED].sort());
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 A tool that was not offered runs nothing: UNKNOWN_TOOL, nothing written, no state row read', () => {
    const asked: [string, Record<string, unknown>][] = [
      ['schedule_interview', { candidateId: Q.scored, scheduledAt: '2026-11-30T08:00:00.000Z', interviewType: 'TECHNICAL', panelIds: [P.p1] }],
      ['get_vote_summary', { candidateId: Q.scored }],
      ['get_candidate', { candidateId: Q.scored }],
      ['update_config', { configType: 'SLA_THRESHOLDS', changes: { APPLIED: 1 } }],
      ['make_me_an_offer', { candidateId: Q.scored }],
    ];
    for (const [name, input] of asked) {
      const r = ask('r1', { answers: [{ tool: { name, input } }, { text: 'I could not do that.' }] });
      ok200(r, name);
      const got = toolResults(r).filter((x) => x.name === name);
      expect.soft(got.length, `${name}: the model got one answer for it`).toBe(1);
      expect.soft(got[0]?.text ?? '', `${name}: UNKNOWN_TOOL`).toContain('UNKNOWN_TOOL');
      expect.soft(readsOf(r, TABLE.state).map((c) => c.op), `${name}: no state row is read`).toEqual([]);
      expect.soft(readsOf(r, TABLE.config).map((c) => c.op), `${name}: no settings row is read`).toEqual([]);
      for (const table of [TABLE.state, TABLE.config, TABLE.pending, 'naleko-pending-actions', TABLE.events, TABLE.notifications]) {
        expect.soft(writesTo(r, table).map((c) => c.op), `${name}: nothing written to ${table}`).toEqual([]);
      }
      expect.soft(bodyOf(r)?.status, `${name}: nothing waits for approval`).not.toBe('PENDING_APPROVAL');
    }
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 list_candidates and list_roles answer what the screens answer R1, filters included, with no other field and nothing of B', () => {
    const t = world();
    const ALLOWED = new Set(['id', 'name', 'stage', 'role_id', 'role_title', 'level', 'sla_status', 'due_at', 'stage_entered_at', 'applied_at', 'mine', 'not_hired_pending']);
    const SAME = ['id', 'name', 'stage', 'role_title', 'level', 'sla_status', 'due_at', 'stage_entered_at', 'applied_at', 'mine'];
    const fleet = 'role-01REC04FLEETAAAAAAAAAAA1';
    const filters: [Record<string, unknown>, Record<string, string>][] = [
      // 20 rows: a longer answer passes the 8000-character cut (rule 3) and reaches the model cut short, so it cannot be compared.
      [{ limit: 20 }, { limit: '20' }],
      [{ stage: 'INTERVIEW', limit: 20 }, { stage: 'INTERVIEW', limit: '20' }],
      [{ role_id: fleet, limit: 20 }, { role_id: fleet, limit: '20' }],
      [{ search: 'mine', limit: 20 }, { search: 'mine', limit: '20' }],
    ];
    const r = ask('r1', tools([...filters.map(([input]) => ({ name: 'list_candidates', input })), { name: 'list_roles', input: {} }]));
    ok200(r, 'R1');
    const got = resultOf(r, 'list_candidates');
    expect(got.length, 'four list_candidates answers').toBe(4);
    for (const [n, [input, query]] of filters.entries()) {
      const screen = candidatesOf('r1', t, query);
      ok200(screen, `GET /v1/candidates ${JSON.stringify(query)}`);
      const want = (bodyOf(screen).candidates as any[]);
      const have = ((got[n]?.candidates ?? []) as any[]);
      expect.soft(have.map((c) => c.id), `${JSON.stringify(input)}: the same candidates in the same order as the screen`).toEqual(want.map((c) => c.id));
      expect.soft(have.map((c) => Object.fromEntries(SAME.map((k) => [k, c[k] ?? null]))), `${JSON.stringify(input)}: the same values`).toEqual(want.map((c) => Object.fromEntries(SAME.map((k) => [k, c[k] ?? null]))));
      for (const [i, c] of have.entries()) {
        const w = want[i];
        expect.soft(!!c?.not_hired_pending, `${c?.id}: a waiting Not hired decision shows as the screen shows it`).toBe(!!w?.not_hired_pending);
        if (w?.not_hired_pending) expect.soft(JSON.stringify(c.not_hired_pending), `${c.id}: and on whom`).toContain(String(w.not_hired_pending.awaiting?.kind ?? 'HR'));
      }
      expect.soft(JSON.stringify(got[n]?.counts ?? null), `${JSON.stringify(input)}: the same counts`).toBe(JSON.stringify(bodyOf(screen).counts ?? null));
      const extra = [...new Set(have.flatMap((c) => Object.keys(c)))].filter((k) => !ALLOWED.has(k));
      expect.soft(extra, `${JSON.stringify(input)}: no field outside rule 3's list reaches the model`).toEqual([]);
    }
    expect.soft(got[1]?.candidates?.length ?? 0, 'the Interview filter finds candidates').toBeGreaterThan(0);
    expect.soft(got[3]?.candidates?.map((c: any) => c.id).sort(), 'the search finds R1\'s two seeded candidates').toEqual(expect.arrayContaining([Q.overdue, Q.soon]));
    const input = modelInput(r);
    // Child lock ask-rec-02.3: the propose_* tool definitions name these fields by design (REC-10's input schemas); the field-name
    // search leaves out those definitions only, and now also reads each tool answer as plain text. Everything else below still
    // searches the whole input.
    for (const k of ['hiring_manager_id', '"source":', '"email":', '"phone":', '"hm_id":', 'hiringManager']) notIn(fieldSearchText(r), k, `"${k}" never reaches the model`);
    notIn(input, MARK.pendingNote, 'nor the planted Not hired note');
    notIn(input, 'sub-hm-a', 'nor the hiring manager\'s id behind a waiting decision');
    notIn(input, Q.bScored, 'nothing of B');
    notIn(input, B, 'nor B\'s company');

    // list_roles: the roles read of the Roles screen, the same roles, with no hiring manager.
    const roles = firstResult(r, 'list_roles');
    const screenRoles = rolesOf('r1', t);
    ok200(screenRoles, 'GET /v1/roles');
    const wantRoles = (bodyOf(screenRoles).roles as any[]);
    const haveRoles = ((roles?.roles ?? []) as any[]);
    const roleId = (x: any) => x?.role_id ?? x?.id;
    expect.soft(haveRoles.map(roleId), 'list_roles: the same roles in the same order as the Roles screen').toEqual(wantRoles.map(roleId));
    for (const [i, x] of haveRoles.entries()) {
      const w = wantRoles[i];
      for (const k of ['job_title', 'level', 'status', 'candidate_count', 'opened_at']) if (k in (x ?? {})) expect.soft(x[k], `${roleId(x)}: ${k} as the screen has it`).toEqual(w?.[k]);
      expect.soft(x?.job_title ?? x?.title, `${roleId(x)}: the title`).toBe(w?.job_title);
    }
    expect.soft([...keysIn(haveRoles)].filter((k) => /hiring_manager|manager|email|criteria/.test(k)), 'list_roles: no hiring manager, email or criteria').toEqual([]);
    notIn(JSON.stringify(roles ?? {}), 'role-b-', 'list_roles: nothing of B');
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 candidate_interviews: each interview\'s numbers as the scores screen has them, the average only from two votes, no note, score, rating or name; one audit row a call', () => {
    const t = world();
    const r = ask('r1', tools([{ name: 'candidate_interviews', input: { candidate_id: Q.scored } }, { name: 'candidate_interviews', input: { candidate_id: Q.flagged } }]));
    ok200(r, 'R1');
    const got = resultOf(r, 'candidate_interviews');
    expect(got.length, 'two answers').toBe(2);
    const sheet = scoresOf('r1', Q.scored, t);
    ok200(sheet, 'GET /v1/candidates/{id}/scores');
    const want = (bodyOf(sheet).interviews as any[]);
    const have = JSON.parse(JSON.stringify(got[0])) as any;
    const list: any[] = have?.interviews ?? [];
    const find = (id: string) => list.find((x) => Object.values(x ?? {}).includes(id));
    expect.soft(list.length, 'both Done interviews').toBe(2);
    for (const w of want) {
      const x = find(w.interview_id);
      expect.soft(x, `${w.interview_id} is there with its id`).toBeTruthy();
      if (!x) continue;
      expect.soft(JSON.stringify(x), `${w.interview_id}: its type`).toContain(w.interview_type);
      expect.soft(JSON.stringify(x), `${w.interview_id}: its status`).toContain('COMPLETED');
      expect.soft([x.vote_count, x.pending_count], `${w.interview_id}: vote_count and pending_count as the scores screen`).toEqual([w.vote_count, w.pending_count]);
      if (w.vote_count >= 2) expect.soft(x.overall, `${w.interview_id}: overall, as the scores screen works it out`).toBe(w.overall);
      else expect.soft('overall' in x, `${w.interview_id}: one vote, so no overall (D-11)`).toBe(false);
    }
    const tech = find(IV.tech);
    expect.soft(JSON.stringify(tech ?? {}), 'the date and time are in South African time (21 Nov 2026, 12:00)').toMatch(/2026-11-21.{1,2}12:00|21 Nov 2026,? 12:00/);
    const forbiddenKeys = ['votes', 'comment', 'scores', 'rating', 'criteria', 'final_score', 'voterId', 'voter', 'voter_name', 'name', 'panel', 'panelIds', 'panel_ids', 'notes'];
    expect.soft([...keysIn(got)].filter((k) => forbiddenKeys.includes(k)), 'no per-person field, no final score, no panel').toEqual([]);
    const text = resultText(r, 'candidate_interviews');
    for (const m of [...NOTE_MARKS, ...RATING_WORDS, ...PANEL_NAMES, ...Object.values(P), ...Object.values(PANEL)]) notIn(text, m, `the model gets no "${m}"`);
    notIn(text, new RegExp(`(?<![\\d.])${String(bodyOf(sheet).final_score).replace('.', '\\.')}(?![\\d])`), `nor the final score (${bodyOf(sheet).final_score})`);
    // A planted per-person score no average can make: p1's Phone screen communication 5 with p1 alone is the count-1 interview; its
    // overall is never sent. The Technical votes' single scores (5, 4, 2, 3) appear only inside an average.
    expect.soft(JSON.stringify(find(IV.phone) ?? {}), 'the one-vote interview carries no score at all').not.toMatch(/"(overall|mean|score|average)"/);

    // One audit row a call: tool name, candidate id, person id, time, and no value.
    const tool = auditRows(r.tables).filter((x) => !JSON.stringify(x).includes(QUESTION));
    expect.soft(tool.length, 'exactly one agent-audit row per candidate_interviews call (two)').toBe(2);
    for (const [cand, row] of [[Q.scored, tool.find((x) => JSON.stringify(x).includes(Q.scored))], [Q.flagged, tool.find((x) => JSON.stringify(x).includes(Q.flagged))]] as const) {
      const s = JSON.stringify(row ?? {});
      expect.soft(s, `${cand}: the row names the tool`).toContain('candidate_interviews');
      expect.soft(s, `${cand}: and the person`).toContain(personOf('r1'));
      expect.soft(s, `${cand}: and a time`).toMatch(/2026-11-23T12:00/);
      for (const m of [...NOTE_MARKS, ...RATING_WORDS, ...PANEL_NAMES, '3.7', '3.8', 'overall', 'vote_count']) notIn(s, m, `${cand}: no value ("${m}")`);
    }
    expect.soft(writesTo(r, TABLE.state).length, 'nothing written to the state table').toBe(0);
  });

  test('AC-5 scheduleInterview/ and submitVote/ are unchanged (planned green before the build)', () => {
    const base = developBase();
    expect(base, 'develop is known (git merge-base HEAD origin/develop)').not.toBe('');
    const changed = changedSince(base);
    if (!changed.some((f) => OWN.test(f))) return; // judged on a change that carries this card's tests
    // Child lock ask-rec-02.4 (NH-305 rule 6): submitVote/feedback-due.mjs may become a re-export of the moved shared/feedback-due-list.mjs.
    expect(changed.filter((f) => /^lambda\/(scheduleInterview|submitVote)\//.test(f) && f !== 'lambda/submitVote/feedback-due.mjs'), 'no file under lambda/scheduleInterview/ or lambda/submitVote/ changes').toEqual([]);
    // Child lock ask-rec-02.6 (NH-451): the classifier may change in comments only (its code stays develop's).
    expect(changed.filter((f) => f === 'lambda/shared/ai-guard.mjs' || (f === 'lambda/talentFlowAiChat/intent-classifier.mjs' && !nh451ClassifierCommentsOnly(base))), 'the AI guard and the classifier are unchanged (rule 8)').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 list_offers: state, expiry and drafted_by_me; salary, benefits and the approver never reach the model, the answer, the stored chat or the audit row', () => {
    const r = ask('r1', shown([{ name: 'list_offers', input: {} }], 'offers', 'These are the offers.'));
    ok200(r, 'R1');
    const got = firstResult(r, 'list_offers');
    const list: any[] = got?.offers ?? [];
    const byId = (id: string) => list.find((o) => Object.values(o ?? {}).includes(id));
    expect.soft(byId(QO.draft), 'the draft offer is there').toMatchObject({ state: 'DRAFT', expires_at: '2026-11-26', drafted_by_me: true });
    expect.soft(byId(QO.sent), 'the sent offer is there').toMatchObject({ state: 'SENT', expires_at: '2026-11-27', drafted_by_me: false });
    expect.soft(byId(QO.later), 'the later offer is there').toMatchObject({ state: 'SENT', expires_at: '2026-12-02' });
    expect.soft(byId(QO.draft)?.candidate_name, 'with the candidate name').toBe('Draft Offerperson');
    expect.soft(byId(QO.draft)?.role_title, 'and the role title').toBe('Fleet controller');
    expect.soft(list.some((o) => JSON.stringify(o).includes(QO.b)), 'nothing of B').toBe(false);
    expect.soft([...keysIn(list)].filter((k) => /salary|benefit|approv|currency|history|by_name|reveal/i.test(k)), 'no salary, benefits or approver field').toEqual([]);
    for (const [what, text] of [['the model\'s input', modelInput(r)], ['the answer, the stored chat and the audit rows', outside(r)]] as const) {
      notIn(text, new RegExp(`${SALARY}|987 654|987,654`), `${what}: no salary`);
      notIn(text, MARK.benefits, `${what}: no benefits text`);
      notIn(text, MARK.approver, `${what}: no approver name`);
      notIn(text, 'approver_name', `${what}: no approver field`);
    }
    const offersScreen = offersOf('r1', world());
    ok200(offersScreen, 'GET /v1/offers');
    expect.soft(list.map((o) => o.offer_id ?? o.id).sort(), 'the same offers as the Offers screen').toEqual((bodyOf(offersScreen).offers as any[]).map((o) => o.offer_id).sort());
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 list_flags: the flags R1 sees on the Flags screen, without the names the two person rules carry; a dismissed flag is gone; B gets none of A\'s', () => {
    const late = withRows(world(), []);
    late[TABLE.state] = (late[TABLE.state] ?? []).map((row) => (plain(row)['PK'] === `CANDIDATE#${Q.flagged}` && plain(row)['SK'] === 'SAGA' ? { ...row, stageEnteredAt: { S: '2026-10-01T08:00:00.000Z' } } : row));
    const ev = evaluate(withEveryRule(late), [Q.flagged]);
    const t = withDismissed(ev.tables, 'r1', Q.flagged, 'RULE-MISSED-001');
    const screen = tilesOf('r1', t);
    ok200(screen, 'GET /v1/intelligence/tiles');
    const tiles = tileList(screen);
    expect(tiles.some((x) => Object.keys(x.why?.facts ?? {}).length > 0), 'a flag carries why.facts (the time rule, stage limit passed)').toBe(true);
    const ruleIds = tiles.filter((x) => x.entityId === Q.flagged).map((x) => x.ruleId);
    for (const id of ['RULE-QUIET-001', 'RULE-OFFER-001', 'RULE-STRONGNO-001', 'RULE-FEEDBACK-001']) expect(ruleIds, `the world has the ${id} flag for the flags candidate`).toContain(id);
    expect(ruleIds, 'the dismissed Missed interview flag is not on R1\'s screen').not.toContain('RULE-MISSED-001');
    expect(JSON.stringify(tiles), 'the screen titles carry the planted names').toContain(VOTER_NAME);

    const r = ask('r1', shown([{ name: 'list_flags', input: {} }], 'flags', 'These are your flags.'), { tables: t });
    ok200(r, 'R1');
    const flags: any[] = firstResult(r, 'list_flags')?.flags ?? [];
    const key = (rule: string, cand: string) => `${rule} ${cand}`;
    const flagKey = (f: any) => key(String(f?.rule_id ?? f?.ruleId ?? ''), String(f?.candidate_id ?? f?.candidateId ?? f?.entity_id ?? ''));
    expect.soft(flags.map(flagKey).sort(), 'the same set the tiles answer gives R1 (rule id and candidate)').toEqual(tiles.map((x) => key(x.ruleId, x.entityId)).sort());
    notIn(flags.map(flagKey), key('RULE-MISSED-001', Q.flagged), 'the dismissed flag is missing');
    for (const tile of tiles) {
      const f = flags.find((x) => flagKey(x) === key(tile.ruleId, tile.entityId));
      if (!f) continue;
      const s = JSON.stringify(f);
      expect.soft(s, `${tile.ruleId}: the candidate's name`).toContain(tile.entityName);
      if (tile.currentStage) expect.soft(s, `${tile.ruleId}: the candidate's stage`).toContain(tile.currentStage);
      for (const [k, v] of Object.entries(tile.why?.facts ?? {})) expect.soft(s, `${tile.ruleId}: why.facts.${k}`).toContain(JSON.stringify(v));
      if (['RULE-STRONGNO-001', 'RULE-FEEDBACK-001'].includes(tile.ruleId)) {
        notIn(s, tile.title, `${tile.ruleId}: no title`);
        expect.soft('title' in f, `${tile.ruleId}: no title field`).toBe(false);
      }
    }
    expect.soft([...keysIn(flags)].filter((k) => ['signals', 'actions', 'description', 'priority', 'score', 'snapshotSignature', 'signals_seen', 'aggregatedItems'].includes(k)), 'no signals, actions or description (spec check round 2)').toEqual([]);
    const input = modelInput(r);
    for (const name of [VOTER_NAME, OWER_NAME, MARK.voterLast, MARK.owerLast]) {
      notIn(input, name, `"${name}" never reaches the model`);
      notIn(storedText(r.tables), name, `"${name}" is not in the stored chat text`);
      notIn(JSON.stringify(auditRows(r.tables)), name, `"${name}" is not in the audit rows`);
    }
    // The flags block shows every flag's full approved title, as the Flags screen does.
    const list = ((bodyOf(r)?.blocks ?? []) as any[]).find((b) => b.kind === 'list');
    expect.soft((list?.items ?? []).slice().sort(), 'the flags block: the Flags screen\'s titles, names included').toEqual(tiles.map((x) => x.title).sort());

    // B's Recruiter: none of A's flags.
    const rB = ask('rB', tools([{ name: 'list_flags', input: {} }]), { tables: t });
    ok200(rB, 'B\'s Recruiter');
    const bText = resultText(rB, 'list_flags');
    expect.soft(bText, 'B\'s list_flags answered').not.toBe('');
    for (const id of aCandidateIds(t)) notIn(bText, id, `B gets none of A's flags (${id})`);
  });

  // ---------------------------------------------------------------- AC-8

  test('AC-8 No panel note, Not hired note or rated name reaches the chat model, the answer, the stored chat or the audit row, across every step A tool', () => {
    const t = flagged();
    const all = [
      { name: 'list_candidates', input: { limit: 50 } },
      { name: 'list_candidates', input: { stage: 'NOT_HIRED' } },
      { name: 'list_roles', input: {} },
      ...[Q.scored, Q.waitHr, Q.decided, Q.flagged].map((id) => ({ name: 'candidate_interviews', input: { candidate_id: id } })),
      { name: 'list_offers', input: {} },
      { name: 'list_flags', input: {} },
    ];
    for (const view of ['candidates', 'interviews', 'offers', 'roles', 'flags']) {
      const r = ask('r1', shown(all, view, 'Here it is.'), { tables: t });
      ok200(r, `R1, view ${view}`);
      expect(toolResults(r).length, 'every tool answered').toBe(all.length + 1);
      expect(toolResults(r).filter((x) => x.isError || /error_code|UNKNOWN_TOOL/.test(x.text)).map((x) => `${x.name}: ${x.text.slice(0, 80)}`), 'and each answered with records, not a refusal').toEqual([]);
      const input = modelInput(r);
      for (const m of NOTE_MARKS) {
        notIn(input, m, `${view}: "${m}" never reaches the model`);
        notIn(outside(r), m, `${view}: "${m}" is not in the answer, the blocks, the stored chat or the audit rows`);
        notIn(JSON.stringify(bodyOf(r)?.structuredData ?? {}), m, `${view}: nor in structuredData`);
      }
      for (const name of [VOTER_NAME, OWER_NAME, MARK.voterLast, MARK.owerLast]) notIn(input, name, `${view}: the rated name "${name}" never reaches the model`);
      // Child lock ask-rec-02.3: propose_not_hired's input schema names "note" by design; this field-name search leaves out the propose_*
      // definitions only, and now also reads each tool answer as plain text (the planted notes and names above are still searched in the
      // whole input).
      for (const k of ['reason_note', 'not_hired_pending.note', '"comment"', '"note"', 'reason_code']) notIn(fieldSearchText(r), k, `${view}: no "${k}" field reaches the model`);
    }
  });

  // ---------------------------------------------------------------- AC-9

  test('AC-9 Every model answer call\'s user part starts with today in South Africa (clock across midnight UTC)', () => {
    // 23:30 UTC on Monday 23 Nov is 01:30 on Tuesday 24 Nov in South Africa.
    const r = ask('r1', tools([{ name: 'list_offers', input: {} }]), { now: '2026-11-23T23:30:00.000Z' });
    ok200(r, 'R1 at 23:30 UTC');
    const turns = questionTurns(r);
    expect(turns.length, 'two answer calls').toBe(2);
    for (const [n, q] of turns.entries()) expect.soft(q.startsWith('<today>Tuesday 24 Nov 2026</today>'), `answer call ${n + 1}: the user part starts with <today>Tuesday 24 Nov 2026</today> (got ${q.slice(0, 60)})`).toBe(true);
    const day = ask('r1', { answers: [{ text: 'Hello' }] }, { now: '2026-11-23T21:59:00.000Z' });
    ok200(day, 'R1 at 21:59 UTC');
    expect.soft(questionTurns(day)[0]?.startsWith('<today>Monday 23 Nov 2026</today>'), 'at 23:59 in South Africa it is still Monday').toBe(true);
  });

  // ---------------------------------------------------------------- AC-10

  test('AC-10 Blocks: each view draws the screen\'s own words, the same blocks come back when the chat is reopened, and every block passes limitBlocks', async () => {
    const { limitBlocks } = (await import(pathToFileURL(join(LAMBDA, 'shared', 'answer-blocks.mjs')).href)) as { limitBlocks: (b: unknown[]) => unknown[] };
    const words = screenWords();
    const t = flagged();
    const runs: Record<string, Run> = {};
    const views: [string, { name: string; input?: Record<string, unknown> }[]][] = [
      ['candidates', [{ name: 'list_candidates', input: { limit: 20 } }]],
      ['roles', [{ name: 'list_roles', input: {} }]],
      ['offers', [{ name: 'list_offers', input: {} }]],
      ['interviews', [{ name: 'candidate_interviews', input: { candidate_id: Q.scored } }]],
      ['flags', [{ name: 'list_flags', input: {} }]],
    ];
    for (const [view, calls] of views) {
      const r = ask('r1', shown(calls, view, 'The screen shows them.'), { tables: t });
      ok200(r, view);
      runs[view] = r;
      const blocks = (bodyOf(r)?.blocks ?? []) as any[];
      expect.soft(blocks.length, `${view}: the answer has blocks`).toBeGreaterThan(0);
      expect.soft(limitBlocks(blocks), `${view}: every block passes limitBlocks unchanged`).toEqual(blocks);
      expect.soft(blocks[0], `${view}: the model's sentence comes first, as text`).toEqual({ kind: 'text', text: 'The screen shows them.' });
      // Reopened: the same blocks come back from the stored chat.
      const chatId = String(bodyOf(r)?.chatId ?? '');
      const reopened = chatRead('r1', chatId, r.tables);
      ok200(reopened, `${view}: GET /v1/chats/{id}`);
      const stored = ((bodyOf(reopened)?.messages ?? []) as any[]).filter((m) => Array.isArray(m.blocks));
      expect.soft(stored.at(-1)?.blocks, `${view}: the reopened chat has the same blocks`).toEqual(blocks);
    }
    const many = ask('r1', shown([{ name: 'list_offers', input: {} }], 'offers', Array.from({ length: 12 }, (_, i) => `Sentence ${i + 1}.`).join('\n\n')), { tables: t });
    ok200(many, 'a long answer');
    expect.soft(((bodyOf(many)?.blocks ?? []) as any[]).length, 'a long answer: at most 8 blocks').toBeLessThanOrEqual(8);
    expect.soft(((bodyOf(many)?.blocks ?? []) as any[]).at(-1)?.kind, 'and the offers table is kept').toBe('table');
    const blocksOf = (view: string) => ((bodyOf(runs[view]!)?.blocks ?? []) as any[]).slice(1);
    const labels = (b: any) => (b?.columns ?? []).map((c: any) => c.label);
    const cells = (b: any) => (b?.rows ?? []).map((row: any) => (b.columns as any[]).map((c) => row.cells?.[c.key]));

    // candidates: the candidate list table.
    const cand = blocksOf('candidates');
    expect.soft(cand.map((b) => b.kind), 'candidates: one table').toEqual(['table']);
    expect.soft(labels(cand[0]), 'candidates: the candidate list\'s headers').toEqual(words.candidateHeaders);
    const screenCands = (bodyOf(candidatesOf('r1', t, { limit: '20' })).candidates as any[]);
    const toolCands = ((firstResult(runs['candidates']!, 'list_candidates')?.candidates ?? []) as any[]);
    expect.soft(toolCands.length, 'candidates: the model got the list').toBe(20);
    expect.soft(cells(cand[0]), 'candidates: name, stage word, stage time words and applied date, as the candidate list draws them')
      .toEqual(toolCands.map((c) => [c.name, words.stage[c.stage], stageTime(c, Date.parse(NOW)), shortDate(c.applied_at)]));
    expect.soft(toolCands.map((c) => c.id), 'candidates: the rows are the screen\'s candidates').toEqual(screenCands.slice(0, toolCands.length).map((c) => c.id));
    const stageTimes = new Set<string>(cells(cand[0]).map((row: string[]) => row[2]));
    for (const s of stageTimes) expect.soft(s === '' || words.stageTimeForms.some((re) => re.test(s)), `"${s}" is one of the candidate list's stage time words`).toBe(true);

    // roles: the Roles table without the hiring manager.
    const roles = blocksOf('roles');
    expect.soft(roles.map((b) => b.kind), 'roles: one table').toEqual(['table']);
    expect.soft(labels(roles[0]), 'roles: the Roles headers without "Hiring manager" (F-4)').toEqual(words.roleHeaders.filter((h) => h !== 'Hiring manager'));
    const screenRoles = (bodyOf(rolesOf('r1', t)).roles as any[]).slice(0, 25);
    expect.soft(cells(roles[0]), 'roles: title, candidate count and opened date').toEqual(screenRoles.map((x) => [x.job_title, String(x.candidate_count ?? 0), x.opened_at ? shortDate(x.opened_at) : '']));

    // offers: the Offers table without the approver.
    const offers = blocksOf('offers');
    expect.soft(offers.map((b) => b.kind), 'offers: one table').toEqual(['table']);
    expect.soft(labels(offers[0]), 'offers: the Offers headers without "Approver"').toEqual(words.offerHeaders.filter((h) => h !== 'Approver'));
    const toolOffers = (firstResult(runs['offers']!, 'list_offers')?.offers ?? []) as any[];
    expect.soft(cells(offers[0]), 'offers: candidate, role, the state word and the expiry date').toEqual(toolOffers.map((o) => [o.candidate_name, o.role_title, words.offerWord[o.state], dayOf(o.expires_at)]));

    // interviews: facts, the type word and the status word, or the average written "3.7 out of 5" from two votes.
    const ivs = blocksOf('interviews');
    expect.soft(ivs.map((b) => b.kind), 'interviews: one facts block').toEqual(['facts']);
    expect.soft(ivs[0]?.items, 'interviews: Phone screen Done (one vote), Technical 3.7 out of 5 (three votes)').toEqual([
      { label: words.ivType['PHONE_SCREEN'], value: words.ivStatus['COMPLETED'] },
      { label: words.ivType['TECHNICAL'], value: `3.7 ${words.outOf}` },
    ]);

    // flags: a list of the Flags screen's titles, nothing added.
    const fl = blocksOf('flags');
    expect.soft(fl.map((b) => b.kind), 'flags: one list').toEqual(['list']);
    expect.soft((fl[0]?.items ?? []).slice().sort(), 'flags: each item is the flag\'s approved title').toEqual(tileList(tilesOf('r1', t)).map((x) => x.title).sort());
  });

  test('AC-10 The word tables: every word the blocks draw is in the screen files they copy (no new words)', () => {
    const words = screenWords();
    // The words the screens hold, read from the files (a moved or renamed screen word fails here, not silently in the answer).
    expect(words.candidateHeaders, 'candidate-list.ts headers').toEqual(['Candidate', 'Stage', 'Stage time', 'Applied']);
    expect(words.roleHeaders, 'roles.page.ts headers').toEqual(['Role', 'Hiring manager', 'Candidates', 'Opened']);
    expect(words.offerHeaders, 'offers.page.ts headers').toEqual(['Candidate', 'Role', 'State', 'Expires', 'Approver']);
    expect(Object.keys(words.stage).length, 'STAGE has the six stage words').toBe(6);
    expect(words.offerWord['SENT'], 'OFFER_WORD').toBe('Sent');
    expect(words.ivType['TECHNICAL'], 'INTERVIEW_WORDS.types').toBe('Technical');
    expect(words.ivStatus['COMPLETED'], 'INTERVIEW_WORDS.status').toBe('Done');
    expect(words.outOf, 'INTERVIEW_WORDS.summary.outOf').toBe('out of 5');
    // A run that draws every view: each string in every block other than the model's own text is a screen word, a record value or a date.
    const t = flagged();
    const allWords = new Set<string>([...words.candidateHeaders, ...words.roleHeaders, ...words.offerHeaders, ...Object.values(words.stage), ...Object.values(words.offerWord), ...Object.values(words.ivType), ...Object.values(words.ivStatus)]);
    for (const [view, calls] of [['offers', [{ name: 'list_offers', input: {} }]], ['candidates', [{ name: 'list_candidates', input: { stage: 'OFFER' } }]]] as const) {
      const r = ask('r1', shown([...calls], view, 'Shown.'), { tables: t });
      ok200(r, view);
      const tbl = ((bodyOf(r)?.blocks ?? []) as any[]).find((b) => b.kind === 'table');
      expect.soft(tbl?.columns?.length ?? 0, `${view}: a table was drawn`).toBeGreaterThan(0);
      for (const c of tbl?.columns ?? []) expect.soft(allWords.has(c.label), `${view}: header "${c.label}" is a screen word`).toBe(true);
    }
  });

  // ---------------------------------------------------------------- AC-11

  test('AC-11 The instructions start "You are Batsi"; "TalentFlow AI" is in neither assistant\'s instructions', () => {
    const r = ask('r1', { answers: [{ text: 'Hello' }] });
    ok200(r, 'Recruitment assistant');
    expect.soft(systemOf(r).startsWith('You are Batsi'), `the Recruitment assistant's instructions start "You are Batsi" (got "${systemOf(r).slice(0, 40)}")`).toBe(true);
    const o = askOnboarding('r1', { answers: [{ text: 'Hello' }] });
    ok200(o, 'onboarding assistant');
    for (const [who, run] of [['Recruitment', r], ['onboarding', o]] as const) {
      for (const c of answersOf(run)) notIn(JSON.stringify(c.body?.system ?? ''), 'TalentFlow AI', `the ${who} assistant's instructions do not say "TalentFlow AI"`);
    }
  });

  // ---------------------------------------------------------------- AC-12

  for (const [assistant, run, cache] of [['talentFlowAiChat', ask, CACHE_TF], ['nalekoAiChat', askOnboarding, CACHE_NALEKO]] as const) {
    test(`AC-12 Saved answers in ${assistant}: per person, per South African day, and never past their hour`, () => {
      const simple = (text: string): ModelScript => ({ intent: 'SIMPLE', answers: [{ text }] });
      const message = 'What does Batsi help with?';
      const first = run('r1', simple('Answer for R1'), { message });
      ok200(first, 'R1 first');
      expect(bodyOf(first)?.message, 'R1 gets the model\'s answer').toBe('Answer for R1');
      expect(rowsOf(first.tables, cache).length, `a saved answer row is written (${cache})`).toBe(1);

      // Positive control: R1 again, ten minutes later, same day: the saved answer.
      const again = run('r1', simple('Should not be asked'), { message, tables: first.tables, now: '2026-11-23T12:10:00.000Z' });
      ok200(again, 'R1 again');
      expect.soft(bodyOf(again)?.message, 'R1 asking again within the hour gets the saved answer (the cache still works)').toBe('Answer for R1');
      expect.soft(answersOf(again).length, 'with no answer call').toBe(0);
      if (assistant === 'talentFlowAiChat') expect.soft(headers(again.tables).find((h) => String(h['sk']).endsWith(String(bodyOf(again)?.chatId)))?.['assistant'], 'a chat started from a saved answer is marked recruitment too').toBe('recruitment');

      // Another Recruiter of the same company: the model's own answer.
      const r2 = run('r2', simple('Answer for R2'), { message, tables: first.tables, now: '2026-11-23T12:10:00.000Z' });
      ok200(r2, 'R2');
      expect.soft(bodyOf(r2)?.message, 'R2 gets the model\'s own answer, not R1\'s').toBe('Answer for R2');
      expect.soft(answersOf(r2).length, 'R2: one answer call').toBe(1);

      // The next South African day (00:05 on Tuesday is 22:05 UTC on Monday): a fresh answer.
      const ttl = rowsOf(first.tables, cache)[0]?.['expiresAt'];
      const nextDay = run('r1', simple('Answer next day'), { message, tables: withExpiry(first.tables, cache, 9_999_999_999), now: '2026-11-23T22:05:00.000Z' });
      ok200(nextDay, 'R1 next day');
      expect.soft(bodyOf(nextDay)?.message, 'R1 on the next South African day gets a fresh answer (even with a saved row still live)').toBe('Answer next day');

      // A row past its expiresAt that is still in the table (DynamoDB deletes late): ignored.
      expect(typeof ttl, 'the saved row has an expiresAt').toBe('number');
      const later = run('r1', simple('Answer after the hour'), { message, tables: first.tables, now: new Date((Number(ttl) + 60) * 1000).toISOString() });
      ok200(later, 'R1 after expiresAt');
      expect.soft(bodyOf(later)?.message, 'a row past its expiresAt is ignored').toBe('Answer after the hour');
    });
  }

  // ---------------------------------------------------------------- AC-13

  test('AC-13 A chat belongs to its assistant: marked "recruitment", the wrong assistant answers 404 and writes nothing, the list shows the mark', () => {
    const rec = ask('r1', { answers: [{ text: 'Recruitment answer' }] });
    ok200(rec, 'a Recruitment chat');
    const recId = String(bodyOf(rec)?.chatId ?? '');
    const recHeader = headers(rec.tables).find((h) => String(h['sk']).endsWith(recId));
    expect.soft(recHeader?.['assistant'], 'the Recruitment chat\'s header is marked recruitment').toBe('recruitment');

    const onb = askOnboarding('r1', { answers: [{ text: 'Onboarding answer' }] }, { tables: rec.tables });
    ok200(onb, 'an onboarding chat');
    const onbId = String(bodyOf(onb)?.chatId ?? '');
    const onbHeader = headers(onb.tables).find((h) => String(h['sk']).endsWith(onbId));
    expect.soft(onbHeader && 'assistant' in onbHeader, 'the onboarding chat has no mark').toBe(false);

    const t = onb.tables;
    const wrong1 = askOnboarding('r1', { answers: [{ text: 'never' }] }, { tables: t, chatId: recId, message: 'And the next one?' });
    noThrow(wrong1, 'nalekoAiChat continuing a Recruitment chat');
    expect.soft([statusOf(wrong1), bodyOf(wrong1)], 'nalekoAiChat continuing a Recruitment chat: 404 Not found').toEqual([404, NOT_FOUND]);
    expect.soft(writesTo(wrong1, CHATS).length + writesTo(wrong1, 'naleko-agent-audit').length + writesTo(wrong1, AUDIT_TF).length, 'and nothing is written to the chats or the audit tables').toBe(0);
    expect.soft(answersOf(wrong1).length, 'and no answer call').toBe(0);

    const wrong2 = ask('r1', { answers: [{ text: 'never' }] }, { tables: t, chatId: onbId, message: 'And the next one?' });
    noThrow(wrong2, 'talentFlowAiChat continuing an onboarding chat');
    expect.soft([statusOf(wrong2), bodyOf(wrong2)], 'talentFlowAiChat continuing an onboarding chat: 404 Not found').toEqual([404, NOT_FOUND]);
    expect.soft(writesTo(wrong2, CHATS).length + writesTo(wrong2, AUDIT_TF).length, 'and nothing is written to the chats or the audit tables').toBe(0);
    expect.soft(answersOf(wrong2).length, 'and no answer call').toBe(0);

    // Positive control: each assistant continues its own chat.
    const own = ask('r1', { answers: [{ text: 'Second Recruitment answer' }] }, { tables: t, chatId: recId, message: 'And the next one?' });
    ok200(own, 'talentFlowAiChat continuing its own chat');
    expect.soft(bodyOf(own)?.chatId, 'the same chat').toBe(recId);
    const ownOnb = askOnboarding('r1', { answers: [{ text: 'Second onboarding answer' }] }, { tables: t, chatId: onbId, message: 'And the next one?' });
    ok200(ownOnb, 'nalekoAiChat continuing its own chat');

    const list = chatList('r1', t);
    ok200(list, 'GET /v1/chats');
    const chats = (bodyOf(list)?.chats ?? []) as any[];
    expect.soft(chats.find((c) => c.chatId === recId)?.assistant, 'the list shows the Recruitment chat\'s mark').toBe('recruitment');
    expect.soft(chats.find((c) => c.chatId === onbId) && 'assistant' in chats.find((c) => c.chatId === onbId), 'and no mark on the onboarding chat').toBe(false);
    expect.soft(Object.keys(chats.find((c) => c.chatId === recId) ?? {}).sort(), 'nothing else in the list changes').toEqual(['assistant', 'chatId', 'title', 'updated']);
  });

  // ---------------------------------------------------------------- AC-14

  test('AC-14 ID, phone and bank numbers in a candidate row and in the question come out hidden in the answer, the stored chat, the blocks and the audit rows', () => {
    const t = withRows(world(), []);
    // A candidate whose name was typed with an ID number, a phone number and a bank account number in it.
    t[TABLE.state] = (t[TABLE.state] ?? []).map((row) => {
      const p = plain(row);
      if (p['PK'] !== `CANDIDATE#${Q.soon}` || p['SK'] !== 'SAGA') return row;
      return { ...row, lastName: { S: `Mine ${NUM.id} ${NUM.phone} ${NUM.bank}` } };
    });
    const message = `Check ID ${NUM.id}, phone ${NUM.phone} and account ${NUM.bank} for candidate ${Q.soon}`;
    const r = ask('r1', shown([{ name: 'list_candidates', input: { search: 'soon' } }, { name: 'candidate_interviews', input: { candidate_id: Q.soon } }], 'candidates', `Their ID is ${NUM.id}, phone ${NUM.phone}, bank ${NUM.bank}.`), { tables: t, message });
    ok200(r, 'R1');
    const blocks = JSON.stringify(bodyOf(r)?.blocks ?? []);
    expect.soft(blocks, 'the blocks hold the candidate row').toContain('Soon');
    const chat = JSON.stringify(chatRows(r.tables));
    const audit = JSON.stringify(auditRows(r.tables));
    expect.soft(auditRows(r.tables).filter((x) => JSON.stringify(x).includes(Q.soon) && !JSON.stringify(x).includes('promptSummary')).length, 'the candidate_interviews audit row is there').toBe(1);
    for (const n of NUMBERS) {
      notIn(String(bodyOf(r)?.message ?? ''), n, `the answer hides ${n}`);
      notIn(blocks, n, `the blocks hide ${n}`);
      notIn(chat, n, `the stored chat (question, answer and blocks) hides ${n}`);
      notIn(audit, n, `the audit rows hide ${n}`);
    }
  });

  // ---------------------------------------------------------------- AC-15

  test('AC-15 Terraform: one new policy on the Recruitment assistant\'s role, roles table reads and the tiles function only; nothing else changes', () => {
    const dir = join(REPO, 'talent-flow-infra');
    const now = readdirSync(dir).filter((f) => f.endsWith('.tf')).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
    const policies = (text: string) => blocksOf(text, 'aws_iam_role_policy').filter((b) => /\brole\s*=\s*aws_iam_role\.ai_chat\.(id|name)\b/.test(b.body));
    // Child lock ask-rec-02.5 (NH-306 rule 6): NH-306 adds one more policy to this role, reading the onboarding Agent API key only
    // (one statement: secretsmanager:GetSecretValue on naleko/agent/api-key*). nh-306.spec.ts AC-10 and allow/nh-306.json judge it; it is
    // left out here, and anything else on the role is judged as before.
    const nh306 = (b: { body: string }) => {
      const s = b.body.replace(/#[^\n]*/g, '').replace(/\s+/g, '');
      return /"secretsmanager:GetSecretValue"/.test(s) && /secret:naleko\/agent\/api-key\*"/.test(s) && ([...s.matchAll(/"[a-z0-9-]+:[A-Za-z*]+"/g)].length === 1) && (s.match(/Effect=/g) ?? []).length === 1;
    };
    const mine = policies(now).filter((p) => !nh306(p));
    const base = developBase();
    expect(base, 'develop is known').not.toBe('');
    const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const was = git('ls-tree', '--name-only', base, 'talent-flow-infra/').split('\n').filter((f) => f.endsWith('.tf')).map((f) => git('show', `${base}:${f}`)).join('\n');
    // Child lock ask-rec-02.6 (NH-451): NH-306's policy is left out on develop's side too, as ask-rec-02.5 leaves it out on this side (else a
    // change that carries this card's stand-in, as NH-451's lock does, finds it "changed").
    const before = policies(was).filter((p) => !nh306(p));
    const squash = (s: string) => s.replace(/#[^\n]*/g, '').replace(/\s+/g, ' ').trim();
    const changed = changedSince(base);
    // Child lock ask-rec-02.2: the one policy is new in this change (PR 688) or already on develop unchanged (every later PR), and
    // in both cases exactly as nh-252.1 pins it. The "nothing else changes" lines judge only a change that is this card's own.
    // Child lock ask-rec-02.3: a third state, grown by exactly the step B statement (PutItem on naleko-pending-actions). Whenever the
    // policy holds that statement (step B's PR and every PR after it), its lines are exactly step A's three and step B's one.
    const { judged: added, isNew, grown } = judgedPoliciesB(mine, before, squash);
    const own = isNew || changed.some((f) => OWN.test(f));
    if (own) {
      for (const p of before) {
        if (grown && p.name === ASK_REC_02_POLICY) continue; // judged below, statement by statement
        expect.soft(mine.some((m) => m.name === p.name && squash(m.body) === squash(p.body)), `the existing policy ${p.name} is unchanged`).toBe(true);
      }
    }
    expect(added.map((a) => a.name), isNew ? 'exactly one new policy on the role, the step A one' : grown ? `no new policy on the role, and ${ASK_REC_02_POLICY} gains only the step B statement` : `no new policy on the role, and ${ASK_REC_02_POLICY} is on develop unchanged`).toEqual([ASK_REC_02_POLICY]);
    expect.soft(pinnedAsNh2521(REPO), `${ASK_REC_02_POLICY} is exactly as nh-252.1 pins it (name, role, no for_each, three lines, or four with step B's)`).toBe(true);
    const body = squash(added[0]!.body);
    const withB = hasStepB(body);
    if (withB) expect.soft(linesAreStepB(), 'with the step B statement, its lines are exactly step A\'s three and step B\'s one').toBe(true);
    const actions = [...body.matchAll(/"([a-z0-9]+:[A-Za-z*]+)"/g)].map((m) => m[1]!);
    expect.soft([...new Set(actions)].sort(), withB ? 'its actions: GetItem and Query on DynamoDB, InvokeFunction on Lambda, and step B\'s PutItem' : 'its actions: GetItem and Query on DynamoDB, InvokeFunction on Lambda').toEqual(withB ? ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:Query', 'lambda:InvokeFunction'] : ['dynamodb:GetItem', 'dynamodb:Query', 'lambda:InvokeFunction']);
    notIn(body, '*', 'no "*" anywhere in it');
    notIn(body.toLowerCase(), 'kms', 'no KMS statement');
    const statements = body.split(/\}\s*,\s*\{/);
    for (const s of statements) {
      if (withB && s.includes('dynamodb:PutItem')) {
        const res = /Resource\s*=\s*(\[[^\]]*\]|"[^"]*"|[\w.]+)/.exec(s)?.[1] ?? '';
        expect.soft(res, 'the PutItem statement names only naleko-pending-actions').toMatch(STEP_B_RESOURCE);
        expect.soft(s, 'and no other action').not.toMatch(/lambda:|GetItem|Query|UpdateItem|DeleteItem|Scan|BatchWrite/);
        expect.soft(isStepBStatement(`{${s.replace(/^\{|\}$/g, '')}}`), 'and it is exactly step B\'s statement (Allow, PutItem, that table, no Condition)').toBe(true);
      } else if (s.includes('dynamodb:')) {
        const res = /Resource\s*=\s*(\[[^\]]*\]|"[^"]*"|[\w.]+)/.exec(s)?.[1] ?? '';
        expect.soft(res, 'the DynamoDB statement names only talent-flow-roles').toMatch(/^(\[\s*)?(aws_dynamodb_table\.talent_flow_roles\.arn|"arn:aws:dynamodb:af-south-1:\$\{var\.aws_account_id\}:table\/\$\{local\.tf_table_roles\}")(\s*,?\s*\])?$/);
        expect.soft(s, 'and no other action').not.toMatch(/lambda:|PutItem|UpdateItem|DeleteItem|Scan|BatchWrite/);
      }
      if (s.includes('lambda:')) {
        const res = /Resource\s*=\s*(\[[^\]]*\]|"[^"]*"|[\w.]+)/.exec(s)?.[1] ?? '';
        expect.soft(res, 'the Lambda statement names only the tiles function').toMatch(/^(\[\s*)?aws_lambda_function\.get_intelligence_tiles\.arn(\s*,?\s*\])?$/);
      }
    }
    const count = (text: string, type: string) => blocksOf(text, type).length;
    if (own) {
      for (const type of ['aws_iam_role', 'aws_apigatewayv2_route', 'aws_dynamodb_table_item', 'aws_lambda_function']) {
        expect.soft(count(now, type), `no new ${type}`).toBe(count(was, type));
      }
    }
  });

  // ---------------------------------------------------------------- AC-20

  test('AC-20 The three starter questions: the tools rule 17 names give, within 5 rounds, exactly the records each meaning covers', () => {
    const t = flagged();
    // "Which candidates are waiting on me?"
    // One stage at a time, so each answer stays under the 8000-character cut (rule 3); every stage a "waiting on me" row can be in.
    const stages = ['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER'];
    const w = ask('r1', tools([...stages.map((stage) => ({ name: 'list_candidates', input: { stage, limit: 20 } })), { name: 'list_flags', input: {} }, { name: 'list_offers', input: {} }]), { tables: t, message: 'Which candidates are waiting on me?' });
    ok200(w, 'waiting on me');
    expect.soft(answersOf(w).length, 'within 5 tool rounds').toBeLessThanOrEqual(6);
    const lists = resultOf(w, 'list_candidates');
    expect.soft(lists.map((x) => typeof x === 'object' && Array.isArray(x?.candidates)), 'each stage\'s list reached the model whole').toEqual(stages.map(() => true));
    const cands = lists.flatMap((x) => (x?.candidates ?? []) as any[]);
    const flags = (firstResult(w, 'list_flags')?.flags ?? []) as any[];
    const offers = (firstResult(w, 'list_offers')?.offers ?? []) as any[];
    const rule = (f: any) => f?.rule_id ?? f?.ruleId;
    const cand = (f: any) => f?.candidate_id ?? f?.candidateId;
    expect.soft(cands.filter((c) => c.mine === true && ['OVERDUE', 'DUE_SOON'].includes(c.sla_status)).map((c) => c.id).sort(), 'mine and overdue or due soon: R1\'s two').toEqual([Q.overdue, Q.soon].sort());
    // Waiting on HR: the candidates the candidate list shows with a Not hired decision waiting on HR (the seeded one among them).
    const onHr = stages.flatMap((stage) => (bodyOf(candidatesOf('r1', t, { stage, limit: '50' })).candidates as any[])).filter((c) => c.not_hired_pending?.awaiting?.kind === 'HR').map((c) => c.id).sort();
    expect(onHr, 'the seeded Not hired decision waits on HR on the candidate list').toContain(Q.waitHr);
    expect.soft(cands.filter((c) => c.not_hired_pending && JSON.stringify(c.not_hired_pending).includes('HR')).map((c) => c.id).sort(), 'the Not hired decisions waiting on HR, as the candidate list has them').toEqual(onHr);
    expect.soft(flags.filter((f) => ['RULE-DECISION-001', 'RULE-APPROVAL-001'].includes(rule(f))).map((f) => `${rule(f)} ${cand(f)}`).sort(), 'the decision and approval flags').toEqual([`RULE-APPROVAL-001 ${Q.flagged}`, `RULE-DECISION-001 ${Q.flagged}`]);
    expect.soft(offers.filter((o) => o.drafted_by_me === true && o.state === 'DRAFT').map((o) => o.offer_id ?? o.id), 'R1\'s own draft offer (sent back)').toEqual([QO.draft]);

    // "Which interviews still need feedback?"
    const f = ask('r1', tools([{ name: 'list_flags', input: {} }]), { tables: t, message: 'Which interviews still need feedback?' });
    ok200(f, 'feedback');
    const fFlags = (firstResult(f, 'list_flags')?.flags ?? []) as any[];
    expect.soft(fFlags.filter((x) => rule(x) === 'RULE-FEEDBACK-001').map(cand), 'the feedback overdue flags').toEqual([Q.flagged]);

    // "Which offers expire this week?" Monday 23 Nov 2026: Sent, expiring 23 to 29 Nov.
    const e = ask('r1', tools([{ name: 'list_offers', input: {} }]), { tables: t, message: 'Which offers expire this week?' });
    ok200(e, 'expire this week');
    expect.soft(questionTurns(e)[0], 'the model has today').toContain('<today>Monday 23 Nov 2026</today>');
    const eOffers = (firstResult(e, 'list_offers')?.offers ?? []) as any[];
    expect.soft(eOffers.filter((o) => o.state === 'SENT' && o.expires_at >= '2026-11-23' && o.expires_at <= '2026-11-29').map((o) => o.offer_id ?? o.id), 'Sent and expiring from today to Sunday').toEqual([QO.sent]);
    expect.soft(eOffers.some((o) => (o.offer_id ?? o.id) === QO.later && o.state === 'SENT'), 'next week\'s sent offer is there to leave out').toBe(true);
  });
});

// ---------------------------------------------------------------- AC-16 (pepla-dev)

test('AC-16 On pepla-dev: the HR robot gets AI_SKIPPED and the tf login (a hiring manager since NH-305) gets AI_SKIPPED too from the Recruitment assistant @pepla-dev', async ({ page }, testInfo) => {
  test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers rule 1 in AC-1.');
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
  const hr = await chat(await signIn('E2E_HR'));
  expect(hr.status(), 'the HR robot (a Recruiter): 200').toBe(200);
  const hrBody = (await hr.json()) as any;
  expect([hrBody.message, hrBody.status], 'with the AI-skipped answer (no model call)').toEqual([AI_SKIPPED_LABEL, 'AI_DISABLED']);
  // Child lock ask-rec-02.4 (NH-305 rule 1): the tf login (admin and manager, no hr_staff) is a hiring manager now, and a robot.
  const tf = await chat(await signIn('E2E_TF'));
  expect(tf.status(), 'the tf login (admin and manager, not a Recruiter): 200').toBe(200);
  const tfBody = (await tf.json()) as any;
  expect([tfBody.message, tfBody.status], 'with the AI-skipped answer (no model call)').toEqual([AI_SKIPPED_LABEL, 'AI_DISABLED']);
});

// ---------------------------------------------------------------- helpers

/** Every `resource "<type>" "<name>" { ... }` block of a Terraform text (braces matched). */
function blocksOf(text: string, type: string): { name: string; body: string }[] {
  const out: { name: string; body: string }[] = [];
  const re = new RegExp(`resource\\s+"${type}"\\s+"([^"]+)"\\s*\\{`, 'g');
  for (let m = re.exec(text); m; m = re.exec(text)) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < text.length && depth > 0; i++) { if (text[i] === '{') depth++; else if (text[i] === '}') depth--; }
    out.push({ name: m[1]!, body: text.slice(m.index + m[0].length, i - 1) });
  }
  return out;
}

/** The screen words rule 7 names, read from the screen files themselves. */
function screenWords() {
  const SRC = join(REPO, 'pepla-web', 'src', 'app', 'features', 'recruitment');
  const read = (f: string) => readFileSync(join(SRC, f), 'utf8');
  const record = (text: string, name: string): Record<string, string> => {
    const body = new RegExp(`${name}\\s*(?::[^=]+)?=\\s*\\{([^}]*)\\}`).exec(text)?.[1] ?? new RegExp(`${name}\\s*:\\s*\\{([^}]*)\\}`).exec(text)?.[1] ?? '';
    return Object.fromEntries([...body.matchAll(/([A-Z_]+)\s*:\s*'([^']*)'/g)].map((m) => [m[1]!, m[2]!]));
  };
  const heads = (text: string) => [...text.matchAll(/<th scope="col">([^<]+)<\/th>/g)].map((m) => m[1]!.trim());
  const list = read('candidate-list.ts');
  const iv = read(join('interviews', 'interview-words.ts'));
  return {
    candidateHeaders: heads(list),
    stage: record(list, 'STAGE'),
    stageTimeForms: [/^Overdue by \d+ days?$/, /^Overdue$/, /^Due in \d+ days?$/, /^Due today$/, /^On track, \d+ days? left$/, /^On track$/].filter((re) => list.includes(re.source.replace(/\^|\$|\\d\+|\s?days\?|\?/g, '').split(' ')[0]!)),
    roleHeaders: heads(read('roles.page.ts')),
    offerHeaders: heads(read('offers.page.ts')),
    offerWord: record(read('offer-words.ts'), 'OFFER_WORD'),
    ivType: record(iv, 'types'),
    ivStatus: record(iv, 'status'),
    outOf: /outOf:\s*'([^']+)'/.exec(iv)?.[1] ?? '',
  };
}
/** candidate-list.ts stageTime(), the words only (the test's copy; AC-10 checks each form is in the screen file). */
function stageTime(r: { due_at?: string; sla_status?: string }, now: number): string {
  if (!r.due_at || !r.sla_status) return '';
  const DAY = 86_400_000;
  const sast = (ms: number) => { const d = new Date(ms + 2 * 3_600_000); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };
  const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
  const n = Math.round((sast(Date.parse(r.due_at)) - sast(now)) / DAY);
  if (r.sla_status === 'OVERDUE') return -n >= 1 ? `Overdue by ${days(-n)}` : 'Overdue';
  if (r.sla_status === 'DUE_SOON') return n >= 1 ? `Due in ${days(n)}` : 'Due today';
  return n >= 1 ? `On track, ${days(n)} left` : 'On track';
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** hire-format.ts shortDate: the South African day, "21 Nov 2026". */
function shortDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(Date.parse(iso) + 2 * 3_600_000);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
/** offer-words.ts dayOf for a YYYY-MM-DD expiry. */
const dayOf = (v?: string) => (v ? shortDate(`${v}T12:00:00+02:00`) : '');
/** Every saved-answer row's expiresAt set to `at` (seconds). */
function withExpiry(t: Tables, cache: string, at: number): Tables {
  const out = structuredClone(t);
  out[cache] = (out[cache] ?? []).map((r) => ({ ...r, expiresAt: { N: String(at) } }));
  return out;
}
