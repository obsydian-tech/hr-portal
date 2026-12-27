import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import {
  A, ALIASES, B, CHATS, HOST, LAMBDA, LABEL, MODEL, NALEKO, NOW, ONB_KEY, ONB_ROUTE, ONE, PEOPLE, PENDING, REC_KEY, REC_ROUTE, REPO, SHARED_ONB, TABLE, TENANTS,
  agentApi, agentCallsOf, answerCalls, answerOf, ask, auditOf, baseFile, baseLambda, baseTables, developBase, dynamo, exportsOf, httpCalls, importsOf, logText,
  mjsUnder, modelCalls, modelOf, outside, packageOf, plain, rateOf, rows, rowsOf, systemTexts, toolsOffered, twin, writes, WHAT,
  type AskOpts, type FetchRule, type ModelScript, type Out, type Person, type Tables,
} from './support/nh-306/run';
import { isNh450SmartMove } from './support/nh-450/older'; // child lock nh-306.2 (NH-450)
import { PIETER, TODAY_PEOPLE, documentsRoute, listRules, personRules, pieterRow, tablesWith } from './support/chat-09/world';
import { av, seed, withChats } from './support/chat-02/world';

/**
 * NH-306 · ASK-REC-04 step A · the Recruitment assistant's program answers onboarding questions (server only, red).
 * Lock acceptance-lock/nh-306: AC-1 to AC-12 of /mnt/project-files/onboarding-cards/specs/NH-306.md (spec check rounds 1 and 2 passed
 * 16 Dec). Where the spec is silent, cards/nh-306.md says what these tests take (T-306.1 up).
 *
 * Every Lambda test runs the real handlers in a fresh Node process against CHAT-05's fake AWS, through CHAT-09's harness
 * (support/nh-306/run.ts says how). The model is a script the test wrote and the Agent API answers only what the test wrote: nothing here
 * calls AWS, Bedrock, an outside host or any AI service. "Develop's copy" is nalekoAiChat, talentFlowAiChat and lambda/shared unpacked
 * from git at the merge base of this change, run the same way. Every test but AC-12 runs once (desktop-1280, no-backend run): nothing here
 * has a screen width. AC-12 is the one pepla-dev test.
 *
 * Planned green before the build: AC-7 (the Recruitment door as on develop; a guard), AC-9's "develop's copy" lines (the same code on
 * both sides until the build), AC-12 (a regression guard on dev). Every other test fails on develop, where talentFlowAiChat answers the
 * onboarding door as the Recruitment assistant.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

const SENTENCE = 'Here is what I found.';
const AI_SKIPPED_LABEL = 'AI skipped: this is test data (cost guardrail). Nothing was sent to an AI service.';
const AI_OFF_LABEL = 'AI is switched off here (cost guardrail). Nothing was sent to an AI service.';
const NO_ACCESS = { error: "You don't have access to Ask Batsi." };
const FORBIDDEN = { error: 'Forbidden' };

/** Rule 3: the onboarding eight (TOOL_DEFINITIONS) and the answer-view tool. */
const ONBOARDING_TOOLS = ['list_employees', 'get_employee', 'assess_employee_risk', 'list_verifications', 'get_verification_summary', 'query_audit_log', 'get_high_risk_report', 'onboard_new_employee', 'show_records'];
/** REC-10's six, for a Recruiter of a company with Recruitment on. */
const REC10_TOOLS = ['list_candidates', 'list_roles', 'propose_move_stage', 'propose_not_hired', 'propose_draft_offer', 'propose_add_candidate'];
/** Recruitment-only tools: never on the onboarding door. */
const NEVER_HERE = ['candidate_interviews', 'list_offers', 'list_flags', 'summarise_interview_notes', 'my_feedback_due'];

/** HR of company A who also holds the Recruitment tick (a Recruiter). */
const RECRUITER: Person = { ...PEOPLE.a1, groups: ['hr_staff', 'perm-recruitment'] };
/** A hiring manager who is not HR (NH-305's caller). */
const HIRING_MANAGER: Person = { ...PEOPLE.a1, sub: 'sub-ahm', staff: 'STAFF-AHM', groups: ['manager'] };

const sorted = (a: readonly string[]) => [...a].sort();
/** The model calls these tools in turn, then answers SENTENCE. */
const script = (...tools: { name: string; input?: Record<string, unknown> }[]): ModelScript => ({
  intent: 'TOOL_REQUIRED',
  answers: [...tools.map((t) => ({ tool: { name: t.name, input: t.input ?? {} } })), { text: SENTENCE }],
});
const say = (text: string, intent: 'SIMPLE' | 'TOOL_REQUIRED' = 'TOOL_REQUIRED'): ModelScript => ({ intent, answers: [{ text }] });

function noThrow(o: Out, how: string): void {
  expect(o.run.error, `${how}: the handler does not throw (${o.run.error?.name}: ${o.run.error?.message})`).toBeUndefined();
}
/** A soft check that `needle` is not in a long text; on failure it prints only the text around the hit. */
function notIn(hay: string, needle: string | RegExp, msg: string): void {
  const at = typeof needle === 'string' ? hay.indexOf(needle) : hay.search(needle);
  expect.soft(at, `${msg}${at >= 0 ? ` (found ${String(needle)} at: …${hay.slice(Math.max(0, at - 150), at + 150)}…)` : ''}`).toBe(-1);
}

/** The tables of a run, with Recruitment's roles table (REC-10's list_roles reads it) and the people of chat-09. */
const world = (t: Tables = tablesWith([pieterRow()])): Tables => ({ ...t, 'talent-flow-roles': [] });

/** One onboarding scenario of the AC-1 set. */
type Scenario = { name: string; o: AskOpts; status: number; then?: (o: Out) => AskOpts };

/** The AC-1 set (D-306.7: no Recruitment row without a company). Each is asked of both programs with the same rows, script and Agent API. */
function scenarios(): Scenario[] {
  const pieter = world();
  const seeded = seed(A, 'STAFF-A1', { n: 306, messages: 2 });
  return [
    { name: 'a list of people (chat-09)', status: 200, o: { tables: world(), question: 'Who is starting soonest?', fetch: agentApi(listRules(TODAY_PEOPLE)), bedrock: script({ name: 'list_employees', input: {} }) } },
    { name: 'one person (chat-09)', status: 200, o: { tables: pieter, question: 'How is Pieter doing?', screen: { view: 'person', employeeId: PIETER }, fetch: agentApi(personRules(pieter, PIETER)), bedrock: script({ name: 'get_employee', input: { id: PIETER } }) } },
    {
      name: 'check rows (chat-05)', status: 200,
      o: { tables: pieter, question: 'Which documents does Pieter still owe?', fetch: agentApi([{ method: 'GET', url: `/agent/v1/verifications?employee_id=${PIETER}`, status: 200, json: documentsRoute(pieter, PIETER).json }]), bedrock: script({ name: 'list_verifications', input: { employee_id: PIETER } }) },
    },
    { name: 'a failed lookup (chat-09)', status: 200, o: { tables: world(), question: 'How is EMP-NOBODY doing?', fetch: agentApi([{ method: 'GET', url: '/agent/v1/employees/EMP-NOBODY', status: 404, json: { error: 'Employee not found' } }]), bedrock: script({ name: 'get_employee', input: { id: 'EMP-NOBODY' } }) } },
    { name: 'a follow-up in a stored chat (chat-02)', status: 200, o: { tables: withChats(world(), seeded), chatId: seeded.id, question: 'And the one after that?', bedrock: say('The next one starts on Monday.') } },
    {
      name: 'a draft from onboard_new_employee (chat-08)', status: 200,
      o: { tables: world(), question: 'Onboard Lerato Khumalo in Finance', bedrock: script({ name: 'onboard_new_employee', input: { firstName: 'Lerato', lastName: 'Khumalo', email: 'lerato.k@sunbird.example', department: 'Finance', role: 'Clerk' } }) },
    },
    { name: 'a Recruiter\'s REC-10 read (rec-10)', status: 200, o: { who: RECRUITER, tables: world(), question: 'Which roles are open?', bedrock: script({ name: 'list_roles', input: {} }) } },
    {
      name: 'the cache hit (chat-02 AC-34)', status: 200, o: { tables: world(), question: 'What does Batsi do?', bedrock: say('Batsi answers onboarding questions.', 'SIMPLE') },
      then: (first) => ({ tables: first.run.tables as Tables, question: 'What does Batsi do?', bedrock: { intent: 'SIMPLE', answers: [] } }),
    },
  ];
}

/** Everything AC-1 compares between two runs of the same question. */
function picture(o: Out, audit: string, rate: string, cache: string) {
  return {
    status: o.status,
    answer: answerOf(o),
    chatRows: rowsOf(o, CHATS),
    model: modelOf(o),
    agentApi: agentCallsOf(o).map((c) => ({ ...c, key: c.key === undefined ? undefined : '<key sent>' })),
    audit: auditOf(o, audit),
    rate: rateOf(o, rate).length,
    cache: rows(o, cache).length,
    proposals: rowsOf(o, PENDING),
  };
}
const naPicture = (o: Out) => picture(o, TABLE.naleko.audit, TABLE.naleko.rate, TABLE.naleko.cache);
const onePicture = (o: Out) => picture(o, TABLE.one.audit, TABLE.one.rate, TABLE.one.cache);

/** Runs a scenario (and its second question, if any) on one program; returns the last run. */
function runScenario(door: 'naleko' | 'one', s: Scenario, file?: string): Out {
  const first = ask(door, { ...s.o, file });
  if (!s.then) return first;
  return ask(door, { ...s.then(first), file });
}

test.describe('NH-306 · ASK-REC-04 step A · the Recruitment assistant\'s program answers onboarding questions (server)', () => {
  test.beforeEach(({}, testInfo) => once(testInfo.project.name));

  // ---------------------------------------------------------------- AC-1

  test('AC-1 On the onboarding door the one program gives nalekoAiChat\'s status, body, chat rows, model requests, Agent API calls and audit for the onboarding question set', () => {
    test.setTimeout(240_000);
    for (const s of scenarios()) {
      const n = runScenario('naleko', s);
      const t = runScenario('one', s);
      noThrow(n, `${LABEL.naleko}, ${s.name}`);
      noThrow(t, `${LABEL.one}, ${s.name}`);
      expect(n.status, `${LABEL.naleko}, ${s.name}: ${s.status} (${WHAT(n)})`).toBe(s.status);
      expect.soft(t.status, `${LABEL.one}, ${s.name}: the same status (${WHAT(t)})`).toBe(n.status);
      const want = naPicture(n);
      const got = onePicture(t);
      expect.soft(got.answer, `${s.name}: the same answer body (chat id and time aside)`).toEqual(want.answer);
      expect.soft(got.chatRows, `${s.name}: the same chat rows (ids aside)`).toEqual(want.chatRows);
      expect.soft(got.model, `${s.name}: the same model requests, in order`).toEqual(want.model);
      expect.soft(got.agentApi, `${s.name}: the same Agent API calls (path, query and body)`).toEqual(want.agentApi);
      expect.soft(got.audit, `${s.name}: the same audit row, in the program's own audit table`).toEqual(want.audit);
      expect.soft(got.rate, `${s.name}: the same hourly count rows, in the program's own table`).toBe(want.rate);
      expect.soft(got.cache, `${s.name}: the same saved answers, in the program's own cache table`).toBe(want.cache);
      expect.soft(got.proposals, `${s.name}: the same proposal rows`).toEqual(want.proposals);
      if (s.then) expect.soft(answerCalls(t).length, `${s.name}: the second question is served from the cache (no answer call)`).toBe(0);
    }
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 Who is let in, in order: not HR 403, another company 403 before any read, no staff id and no sub 401, robot AI-skipped, AI off, switch off, the 51st question 429', () => {
    test.setTimeout(240_000);
    const same = (o: AskOpts, how: string) => {
      const { n, t } = twin(o);
      noThrow(n, `${LABEL.naleko}, ${how}`);
      noThrow(t, `${LABEL.one}, ${how}`);
      expect.soft(t.status, `${how}: the one program gives nalekoAiChat's status (${WHAT(t)})`).toBe(n.status);
      expect.soft(t.json, `${how}: and nalekoAiChat's body`).toEqual(n.json);
      return { n, t };
    };
    // Not HR (a hiring manager among them): 403 with the onboarding words, nothing outside the handler.
    for (const who of ['aEmployee', 'aManager', 'aGuest', 'aNone', 'aIt', 'aRecruiter', 'aAdmin', 'aTf'] as const) {
      const { t } = same({ who }, `${who} (not HR)`);
      expect.soft(t.status, `${who}: 403`).toBe(403);
      expect.soft(t.json, `${who}: the onboarding words`).toEqual({ error: 'Only HR can use Batsi chat' });
      expect.soft(outside(t), `${who}: no call of any kind`).toEqual([]);
    }
    const hm = same({ who: HIRING_MANAGER }, 'a hiring manager who is not HR');
    expect.soft(hm.t.status, 'a hiring manager who is not HR: 403 on this door').toBe(403);
    // HR of another company: 403 Forbidden before any read (only the founding company's key works, F-306.1).
    for (const who of ['b1', 'bTwin', 'c1', 'e1', 'f1'] as const) {
      const { t } = same({ who }, `${who} (HR of another company)`);
      expect.soft([t.status, t.json], `${who}: 403 Forbidden`).toEqual([403, FORBIDDEN]);
      expect.soft(outside(t), `${who}: no read of any table, no key, no model`).toEqual([]);
    }
    // The company never comes from the request: HR of B naming the founding company in the body, the query and the headers is refused the same way.
    const forged = { body: { message: 'Who is starting soonest?', templateId: 'freeform', screenContext: { view: 'today' }, tenant_id: A, tenantId: A, companyId: A, company: A },
      query: { tenant_id: A, tenantId: A }, headers: { 'x-tenant-id': A, 'x-company-id': A } };
    for (const who of ['b1', 'bTwin'] as const) {
      const { t } = same({ who, ...forged }, `${who} naming the founding company in the body, query and headers`);
      expect.soft([t.status, t.json], `${who} with the founding company in the request: still 403 Forbidden`).toEqual([403, FORBIDDEN]);
      expect.soft(outside(t), `${who} with the founding company in the request: no read of any table, no key, no model`).toEqual([]);
    }
    // HR with no staff id and no sub: 401.
    const nobody: Person = { ...PEOPLE.a1, sub: '', staff: undefined };
    const anon = same({ who: nobody, claims: { 'cognito:username': '' } }, 'HR with no staff id and no sub');
    expect.soft(anon.t.status, 'HR with no staff id and no sub: 401').toBe(401);
    expect.soft(answerCalls(anon.t), 'and no model call').toEqual([]);
    // A robot HR login of the founding company: AI skipped, nothing read or written.
    const robot = same({ who: 'aRobot', bedrock: say('never') }, 'the robot HR login');
    expect.soft([robot.t.status, robot.t.json?.message], 'the robot: 200 with the AI-skipped words').toEqual([200, AI_SKIPPED_LABEL]);
    expect.soft(outside(robot.t), 'the robot: nothing read or written, no key, no model').toEqual([]);
    // AI off (the emergency setting): the off answer, no model call.
    const off = same({ env: { AI_CALLS_ENABLED: 'false' }, bedrock: say('never') }, 'AI_CALLS_ENABLED false');
    expect.soft([off.t.status, off.t.json?.message], 'AI off: 200 with the off words').toEqual([200, AI_OFF_LABEL]);
    expect.soft(modelCalls(off.t), 'AI off: no model call').toEqual([]);
    // Ask Batsi switched off for the company: the switch answer, no model call.
    const sw = same({ tables: world(baseTables('off')), bedrock: say('never') }, 'Ask Batsi off for company A');
    expect.soft(sw.n.status, 'Ask Batsi off: nalekoAiChat does not answer 200').not.toBe(200);
    expect.soft(modelCalls(sw.t), 'Ask Batsi off: no model call').toEqual([]);
    // The hourly limit: with 50 questions counted this hour the next is 429 and calls no model; with 49 it is answered.
    const window = Math.floor(Date.parse(NOW) / 3_600_000) * 3600;
    // child lock nh-306.3 (NH-451): TalentFlow's table has two keys (pk and sk COUNT); nalekoAiChat's has pk only.
    const counted = (table: string, count: number): Tables => ({ ...world(), [table]: [av({ pk: `rateLimit#STAFF-A1#${window}`, ...(table === TABLE.one.rate ? { sk: 'COUNT' } : {}), requestCount: count, expiresAt: window + 3600 })] });
    for (const [door, table] of [['naleko', TABLE.naleko.rate], ['one', TABLE.one.rate]] as const) {
      const full = ask(door, { tables: counted(table, 50), bedrock: say('never') });
      expect.soft(full.status, `${LABEL[door]}: the 51st question in the hour is 429 (${WHAT(full)})`).toBe(429);
      expect.soft(modelCalls(full), `${LABEL[door]}: and calls no model`).toEqual([]);
      expect.soft(writes(full, CHATS), `${LABEL[door]}: and stores no chat`).toEqual([]);
      const room = ask(door, { tables: counted(table, 49), bedrock: say('Fine.') });
      expect.soft(room.status, `${LABEL[door]}: the 50th question is answered (${WHAT(room)})`).toBe(200);
    }
    const n429 = ask('naleko', { tables: counted(TABLE.naleko.rate, 50), bedrock: say('never') });
    const t429 = ask('one', { tables: counted(TABLE.one.rate, 50), bedrock: say('never') });
    expect.soft(t429.json, 'the 429 body is nalekoAiChat\'s').toEqual(n429.json);
    // The one program's hourly count is its own: a full count in nalekoAiChat's table does not stop it.
    const other = ask('one', { tables: counted(TABLE.naleko.rate, 50), bedrock: say('Fine.') });
    expect.soft(other.status, 'nalekoAiChat\'s count does not limit the one program (its own table, rule 6)').toBe(200);
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 Tools: exactly the onboarding eight and show_records; a Recruiter with Recruitment on also gets REC-10\'s six; never a Recruitment-only tool', () => {
    test.setTimeout(120_000);
    const hr = ask('one', { tables: world(), bedrock: say('Fine.') });
    noThrow(hr, 'HR');
    expect(hr.status, `HR: 200 (${WHAT(hr)})`).toBe(200);
    expect(toolsOffered(hr).length, 'HR: one answer call').toBe(1);
    expect.soft(sorted(toolsOffered(hr)[0]!), 'HR: exactly the onboarding eight and show_records').toEqual(sorted(ONBOARDING_TOOLS));
    const rec = ask('one', { who: RECRUITER, tables: world(), bedrock: say('Fine.') });
    expect(rec.status, `Recruiter: 200 (${WHAT(rec)})`).toBe(200);
    expect.soft(sorted(toolsOffered(rec)[0] ?? []), 'Recruiter, Recruitment on: the onboarding eight, show_records and REC-10\'s six').toEqual(sorted([...ONBOARDING_TOOLS, ...REC10_TOOLS]));
    const noRec = world({ ...world(), [TENANTS]: (baseTables('on')[TENANTS] ?? []).map((r: any) => (plain(r)['tenant_id'] === A ? av({ ...plain(r), modules: new Set(['onboarding', 'ask_batsi']) }) : r)) });
    const recOff = ask('one', { who: RECRUITER, tables: noRec, bedrock: say('Fine.') });
    expect(recOff.status, `Recruiter, Recruitment off: 200 (${WHAT(recOff)})`).toBe(200);
    expect.soft(sorted(toolsOffered(recOff)[0] ?? []), 'Recruiter, Recruitment off: only the onboarding eight and show_records').toEqual(sorted(ONBOARDING_TOOLS));
    for (const run of [hr, rec, recOff]) for (const name of NEVER_HERE) expect.soft(toolsOffered(run).flat(), `${name} is never offered on the onboarding door`).not.toContain(name);
    // The views show_records takes are the onboarding ones (the same tool definition nalekoAiChat sends).
    const n = ask('naleko', { tables: world(), bedrock: say('Fine.') });
    const showOf = (o: Out) => answerCalls(o)[0]?.body?.tools?.find((x: any) => x.name === 'show_records');
    expect.soft(showOf(hr), 'show_records is nalekoAiChat\'s (the onboarding views)').toEqual(showOf(n));
    for (const r of [hr, rec]) for (const d of answerCalls(r)[0]?.body?.tools ?? []) {
      const twinTool = [...(answerCalls(n)[0]?.body?.tools ?? []), ...(answerCalls(ask('naleko', { who: RECRUITER, tables: world(), bedrock: say('Fine.') }))[0]?.body?.tools ?? [])].find((x: any) => x.name === d.name);
      expect.soft(d, `the tool ${d.name} is described exactly as nalekoAiChat describes it`).toEqual(twinTool);
    }
    // A Recruitment-only tool asked for anyway is refused as unknown and reads nothing.
    for (const name of NEVER_HERE) {
      const run = ask('one', { who: RECRUITER, tables: world(), bedrock: script({ name, input: { candidate_id: 'cand-1' } }) });
      const twinRun = ask('naleko', { who: RECRUITER, tables: world(), bedrock: script({ name, input: { candidate_id: 'cand-1' } }) });
      noThrow(run, name);
      expect.soft(run.status, `${name} asked for: still 200 (${WHAT(run)})`).toBe(200);
      const toolResult = JSON.stringify(answerCalls(run)[1]?.body?.messages?.slice(-1) ?? []);
      expect.soft(toolResult, `${name} asked for: the tool answer says it is not a tool here`).toContain('UNKNOWN_TOOL');
      expect.soft(dynamo(run).filter((c) => /talent-flow-(state|roles|config)/.test(String(c.table))), `${name} asked for: no Recruitment table is read`).toEqual([]);
      expect.soft(outside(run).filter((c) => c.service === 'lambda'), `${name} asked for: no other function is called`).toEqual([]);
      expect.soft(modelOf(run), `${name} asked for: the same requests as nalekoAiChat`).toEqual(modelOf(twinRun));
    }
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 Instructions and models: nalekoAiChat\'s instruction text and the ONBOARDING_ model settings; never the Recruitment names or the bare old names', () => {
    test.setTimeout(180_000);
    const n = ask('naleko', { tables: world(), bedrock: say('Fine.') });
    const t = ask('one', { tables: world(), bedrock: say('Fine.') });
    const rec = ask('one', { who: RECRUITER, route: REC_ROUTE, tables: world(), bedrock: say('Fine.') });
    expect(t.status, `onboarding door: 200 (${WHAT(t)})`).toBe(200);
    expect(rec.status, `Recruitment door: 200 (${WHAT(rec)})`).toBe(200);
    const sys = systemTexts(t)[0] ?? '';
    expect(sys.length, 'the onboarding door sends an instruction text').toBeGreaterThan(200);
    expect.soft(sys, 'it is nalekoAiChat\'s instruction text, exactly').toBe(systemTexts(n)[0]);
    expect.soft(sys, 'and not the Recruitment assistant\'s').not.toBe(systemTexts(rec)[0]);
    // Which model for which call: the intent call and a SIMPLE answer on the fast setting, a TOOL_REQUIRED answer on the smart one.
    const simple = ask('one', { tables: world(), bedrock: say('Fine.', 'SIMPLE') });
    const hard = ask('one', { tables: world(), bedrock: say('Fine.', 'TOOL_REQUIRED') });
    const kindModel = (o: Out) => modelCalls(o).map((c) => [c.kind, c.modelId]);
    expect.soft(kindModel(simple), 'SIMPLE: the intent call and the answer on ONBOARDING_MODEL_FAST').toEqual([['intent', MODEL.fast], ['answer', MODEL.fast]]);
    expect.soft(kindModel(hard), 'TOOL_REQUIRED: the intent call on the fast setting, the answer on ONBOARDING_MODEL_SMART').toEqual([['intent', MODEL.fast], ['answer', MODEL.smart]]);
    expect.soft(kindModel(simple), 'nalekoAiChat does the same with its own names').toEqual(kindModel(ask('naleko', { tables: world(), bedrock: say('Fine.', 'SIMPLE') })));
    // A long stored chat: its history is summarised on the fast setting.
    const long = seed(A, 'STAFF-A1', { n: 3064, messages: 16 });
    const sum = ask('one', { tables: withChats(world(), long), chatId: long.id, question: 'And now?', bedrock: say('Fine.') });
    expect(sum.status, `a long chat: 200 (${WHAT(sum)})`).toBe(200);
    const sums = modelCalls(sum).filter((c) => c.kind === 'summary');
    expect(sums.length, 'a long chat: the history is summarised (a summary call)').toBe(1);
    expect.soft(sums[0]?.modelId, 'the summary call is on ONBOARDING_MODEL_FAST').toBe(MODEL.fast);
    expect.soft(kindModel(sum), 'the long chat\'s calls are nalekoAiChat\'s').toEqual(kindModel(ask('naleko', { tables: withChats(world(), long), chatId: long.id, question: 'And now?', bedrock: say('Fine.') })));
    // No run of the onboarding door ever names the Sonnet trap (BEDROCK_MODEL_*), the bare MODEL_SMART or MODEL_FAST.
    for (const run of [t, simple, hard, sum]) for (const c of modelCalls(run)) {
      expect.soft([MODEL.fast, MODEL.smart], `every onboarding model call uses an ONBOARDING_MODEL_ setting (got ${c.modelId})`).toContain(c.modelId);
    }
    // The aliases setting is the onboarding one: with it unset the onboarding door still uses ONBOARDING_MODEL_FAST/SMART.
    const noAlias = ask('one', { tables: world(), env: { ONBOARDING_MODEL_ALIASES: undefined }, bedrock: say('Fine.', 'SIMPLE') });
    expect.soft(kindModel(noAlias), 'with ONBOARDING_MODEL_ALIASES unset: the same models').toEqual([['intent', MODEL.fast], ['answer', MODEL.fast]]);
    expect.soft(ALIASES.length, 'the aliases setting is set in these runs').toBeGreaterThan(2);
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 The right key and address: the onboarding lookups go to the onboarding Agent API with the naleko key, never the Recruitment key; no address set means no call', () => {
    test.setTimeout(120_000);
    const pieter = world();
    const o: AskOpts = { tables: pieter, question: 'How is Pieter doing?', fetch: agentApi(personRules(pieter, PIETER)), bedrock: script({ name: 'get_employee', input: { id: PIETER } }) };
    const t = ask('one', o);
    noThrow(t, 'one lookup');
    expect(t.status, `one lookup: 200 (${WHAT(t)})`).toBe(200);
    const http = httpCalls(t);
    expect(http.length, 'the lookup calls the Agent API').toBeGreaterThan(0);
    for (const c of http) {
      expect.soft(String(c.url).startsWith(`${HOST.one}/`), `each call goes to ONBOARDING_AGENT_API_BASE_URL (got ${c.url})`).toBe(true);
      expect.soft(c.headers?.['x-api-key'], 'each call carries the key read from naleko/agent/api-key').toBe(ONB_KEY);
    }
    notIn(JSON.stringify(t.run.calls), REC_KEY, 'the Recruitment key (AGENT_API_KEY_SECRET_NAME) is never sent or logged');
    notIn(JSON.stringify(t.run.calls), HOST.wrong, 'the bare AGENT_API_BASE_URL is never called');
    const facts = JSON.stringify(answerCalls(t)[1]?.body?.messages ?? []);
    expect.soft(facts, 'the model got the lookup\'s answer (the key was accepted)').toContain('Pieter');
    // With ONBOARDING_AGENT_API_BASE_URL unset: no call to any address (not the bare setting, not develop's default host).
    const unset = ask('one', { ...o, env: { ONBOARDING_AGENT_API_BASE_URL: undefined } });
    noThrow(unset, 'no address set');
    expect.soft(httpCalls(unset), 'no address set: no Agent API call at all').toEqual([]);
    notIn(JSON.stringify(unset.run.calls), 'fou21cj8tj', 'no address set: develop\'s default host is never called');
    // With the onboarding key's name unset: nothing is sent with the Recruitment key.
    const noKey = ask('one', { ...o, env: { ONBOARDING_AGENT_API_KEY_SECRET_NAME: undefined } });
    noThrow(noKey, 'no key name set');
    for (const c of httpCalls(noKey)) expect.soft(c.headers?.['x-api-key'], 'no key name set: the Recruitment key is never sent').not.toBe(REC_KEY);
    // The Recruitment door still uses its own key setting (talent-flow/agent/api-key), untouched by the onboarding names.
    expect.soft(logText(t), 'the key is never written to the log').not.toContain(ONB_KEY);
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 Chats stay apart: a Recruitment chat is 404 on the onboarding door, a new onboarding chat has no mark, an unmarked chat is 404 on the Recruitment door, and a saved answer never crosses doors, people or South African days', () => {
    test.setTimeout(180_000);
    const recChat = seed(A, 'STAFF-A1', { n: 3061, messages: 2 });
    const marked = withChats(world(), recChat);
    marked[CHATS] = marked[CHATS]!.map((r: any) => (String(plain(r)['sk']).startsWith('CHAT#') ? av({ ...plain(r), assistant: 'recruitment' }) : r));
    const cont = ask('one', { tables: marked, chatId: recChat.id, question: 'And then?', bedrock: say('never') });
    expect.soft(cont.status, `continuing a Recruitment chat on the onboarding door: 404 (${WHAT(cont)})`).toBe(404);
    expect.soft(writes(cont, CHATS), 'and nothing is written to the chats (the hourly count is kept, as nalekoAiChat keeps it)').toEqual([]);
    expect.soft(writes(cont, TABLE.one.audit), 'nor to the audit table').toEqual([]);
    expect.soft(modelCalls(cont), 'and no model is called').toEqual([]);
    const contN = ask('naleko', { tables: marked, chatId: recChat.id, question: 'And then?', bedrock: say('never') });
    expect.soft([cont.status, cont.json], 'nalekoAiChat says the same').toEqual([contN.status, contN.json]);
    expect.soft(writes(cont).map((w) => w.op), 'and writes what nalekoAiChat writes (its own tables)').toEqual(writes(contN).map((w) => w.op));
    const fresh = ask('one', { tables: world(), bedrock: say('Fine.') });
    expect(fresh.status, `a new chat: 200 (${WHAT(fresh)})`).toBe(200);
    const headers = rows(fresh, CHATS).filter((r) => String(r['sk']).startsWith('CHAT#'));
    expect(headers.length, 'a new chat: one header row').toBe(1);
    expect.soft(headers[0]!['assistant'], 'a new onboarding chat has no assistant mark').toBeUndefined();
    const plainChat = seed(A, 'STAFF-A1', { n: 3062, messages: 2 });
    const back = ask('one', { who: RECRUITER, route: REC_ROUTE, tables: withChats(world(), plainChat), chatId: plainChat.id, question: 'And then?', bedrock: say('never') });
    expect.soft(back.status, `continuing an unmarked chat on the Recruitment door: still 404 (${WHAT(back)})`).toBe(404);
    // The cache: an answer saved on one door is not served on the other (same person, same first question).
    const q = 'What should I do first today?';
    const onbFirst = ask('one', { who: RECRUITER, tables: world(), question: q, bedrock: say('Onboarding answer.', 'SIMPLE') });
    expect(onbFirst.status, `onboarding door first: 200 (${WHAT(onbFirst)})`).toBe(200);
    expect(rows(onbFirst, TABLE.one.cache).length, 'the onboarding door saved its answer in the one cache table').toBe(1);
    const recAfter = ask('one', { who: RECRUITER, route: REC_ROUTE, tables: onbFirst.run.tables as Tables, question: q, bedrock: say('Recruitment answer.', 'SIMPLE') });
    expect.soft(recAfter.status, `then the Recruitment door: 200 (${WHAT(recAfter)})`).toBe(200);
    expect.soft(answerCalls(recAfter).length, 'then the Recruitment door: a cache miss (the model is asked)').toBe(1);
    notIn(recAfter.text, 'Onboarding answer.', 'the Recruitment door never serves the onboarding answer');
    const recFirst = ask('one', { who: RECRUITER, route: REC_ROUTE, tables: world(), question: q, bedrock: say('Recruitment answer.', 'SIMPLE') });
    expect(recFirst.status, `Recruitment door first: 200 (${WHAT(recFirst)})`).toBe(200);
    expect(rows(recFirst, TABLE.one.cache).length, 'the Recruitment door saved its answer').toBe(1);
    const onbAfter = ask('one', { who: RECRUITER, tables: recFirst.run.tables as Tables, question: q, bedrock: say('Onboarding answer.', 'SIMPLE') });
    expect.soft(onbAfter.status, `then the onboarding door: 200 (${WHAT(onbAfter)})`).toBe(200);
    expect.soft(answerCalls(onbAfter).length, 'then the onboarding door: a cache miss (the model is asked)').toBe(1);
    notIn(onbAfter.text, 'Recruitment answer.', 'the onboarding door never serves the Recruitment answer');
    // And the onboarding door's own saved answer is served to the same question on the same door (the cache works there).
    const again = ask('one', { who: RECRUITER, tables: onbFirst.run.tables as Tables, question: q, bedrock: { intent: 'SIMPLE', answers: [] } });
    expect.soft([again.status, answerCalls(again).length], 'the same question again on the onboarding door: 200 from the cache').toEqual([200, 0]);
    // Lock check r1 F-1: a saved answer is kept apart per person and per South African day (ASK-REC-02 rule 12, kept by the move).
    // The sharp pair: a Recruiter (whose answer may carry Recruitment rows) and HR of the same company without the tick, same first question.
    const recSaved = ask('one', { who: RECRUITER, tables: world(), question: q, bedrock: say('Recruiter answer.', 'SIMPLE') });
    expect(recSaved.status, `the Recruiter saves an answer: 200 (${WHAT(recSaved)})`).toBe(200);
    expect(rows(recSaved, TABLE.one.cache).length, 'the Recruiter\'s answer is saved').toBe(1);
    const otherHr = ask('one', { who: 'a2', tables: recSaved.run.tables as Tables, question: q, bedrock: say('HR answer.', 'SIMPLE') });
    expect.soft(otherHr.status, `then HR of the same company without the tick: 200 (${WHAT(otherHr)})`).toBe(200);
    expect.soft(answerCalls(otherHr).length, 'then HR without the tick: a cache miss (the model is asked), never the Recruiter\'s saved answer').toBe(1);
    notIn(otherHr.text, 'Recruiter answer.', 'HR without the tick is never served the Recruiter\'s saved answer');
    const hrSaved = ask('one', { who: 'a2', tables: world(), question: q, bedrock: say('HR answer.', 'SIMPLE') });
    expect(rows(hrSaved, TABLE.one.cache).length, 'HR without the tick saves an answer').toBe(1);
    const recAfterHr = ask('one', { who: RECRUITER, tables: hrSaved.run.tables as Tables, question: q, bedrock: say('Recruiter answer.', 'SIMPLE') });
    expect.soft(answerCalls(recAfterHr).length, 'and the other way round: the Recruiter gets a cache miss').toBe(1);
    notIn(recAfterHr.text, 'HR answer.', 'the Recruiter is never served the other HR person\'s saved answer');
    // The day: 23:30 and 23:50 SAST are the same day (a hit, the positive control); 23:50 and 00:10 the next morning (20 minutes apart,
    // inside the saved row's hour) are not (a miss).
    const at = (utc: string) => `${NOW.slice(0, 10)}T${utc}:00.000Z`;
    const late = ask('one', { tables: world(), question: q, now: at('21:30'), bedrock: say('Late answer.', 'SIMPLE') });
    expect(rows(late, TABLE.one.cache).length, `an answer saved at 23:30 SAST (${WHAT(late)})`).toBe(1);
    const sameDay = ask('one', { tables: late.run.tables as Tables, question: q, now: at('21:50'), bedrock: { intent: 'SIMPLE', answers: [] } });
    expect.soft([sameDay.status, answerCalls(sameDay).length], 'the same question at 23:50 SAST the same day: 200 from the cache').toEqual([200, 0]);
    const saved2350 = ask('one', { tables: world(), question: q, now: at('21:50'), bedrock: say('Before midnight.', 'SIMPLE') });
    expect(rows(saved2350, TABLE.one.cache).length, 'an answer saved at 23:50 SAST').toBe(1);
    const nextDay = ask('one', { tables: saved2350.run.tables as Tables, question: q, now: at('22:10'), bedrock: say('After midnight.', 'SIMPLE') });
    expect.soft(nextDay.status, `the same question at 00:10 SAST the next day: 200 (${WHAT(nextDay)})`).toBe(200);
    expect.soft(answerCalls(nextDay).length, 'the next South African day: a cache miss (the model is asked)').toBe(1);
    notIn(nextDay.text, 'Before midnight.', 'yesterday\'s saved answer is never served the next South African day');
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 The Recruitment door is unchanged: Recruiter, hiring manager, HR without the tick and company B get develop\'s answers; no route key is the Recruitment door (planned green)', () => {
    test.setTimeout(240_000);
    const base = baseFile('talentFlowAiChat');
    const sample: { name: string; o: AskOpts }[] = [
      { name: 'a Recruiter, a plain answer', o: { who: RECRUITER, tables: world(), question: 'Which candidates need me?', bedrock: say('Two candidates need you.') } },
      { name: 'a Recruiter, a roles read', o: { who: RECRUITER, tables: world(), question: 'Which roles are open?', bedrock: script({ name: 'list_roles', input: {} }) } },
      { name: 'a hiring manager (NH-305)', o: { who: HIRING_MANAGER, tables: world(), question: 'Who is waiting on me?', bedrock: say('Nobody is waiting on you.') } },
      { name: 'HR without the Recruitment tick', o: { who: 'a1', tables: world(), question: 'Which candidates need me?', bedrock: say('never') } },
      { name: 'HR with the tick in company B', o: { who: { ...PEOPLE.b1, groups: ['hr_staff', 'perm-recruitment'] }, tables: world(), question: 'Which candidates need me?', bedrock: say('B answer.') } },
      { name: 'the robot', o: { who: { ...PEOPLE.aRobot, groups: ['hr_staff', 'perm-recruitment', 'e2e-robots'] }, tables: world(), question: 'Which candidates need me?', bedrock: say('never') } },
    ];
    // The settings develop gives the program (the onboarding ones are new; develop's code ignores them either way).
    for (const s of sample) {
      const now = ask('one', { ...s.o, route: REC_ROUTE });
      const was = ask('one', { ...s.o, route: REC_ROUTE, file: base });
      noThrow(now, s.name);
      noThrow(was, `${s.name} (develop)`);
      expect.soft(now.status, `${s.name}: develop's status (${WHAT(now)} vs ${WHAT(was)})`).toBe(was.status);
      expect.soft(answerOf(now), `${s.name}: develop's answer body`).toEqual(answerOf(was));
      expect.soft(modelOf(now), `${s.name}: develop's model requests`).toEqual(modelOf(was));
      expect.soft(rowsOf(now, CHATS), `${s.name}: develop's chat rows`).toEqual(rowsOf(was, CHATS));
      expect.soft(auditOf(now, TABLE.one.audit), `${s.name}: develop's audit row`).toEqual(auditOf(was, TABLE.one.audit));
      // No route key at all is the Recruitment door, not the onboarding one (D-306.3).
      const none = ask('one', { ...s.o, route: null });
      expect.soft([none.status, answerOf(none)], `${s.name}, no route key: the Recruitment door's answer`).toEqual([now.status, answerOf(now)]);
    }
    const hrNoTick = ask('one', { who: 'a1', route: REC_ROUTE, tables: world(), bedrock: say('never') });
    expect.soft([hrNoTick.status, hrNoTick.json], 'HR without the tick on the Recruitment door: 403 with the Recruitment words').toEqual([403, NO_ACCESS]);
    const rec = ask('one', { who: RECRUITER, route: REC_ROUTE, tables: world(), bedrock: say('Fine.') });
    for (const c of modelCalls(rec)) expect.soft([MODEL.sonnet], `the Recruitment door still uses BEDROCK_MODEL_* (got ${c.modelId})`).toContain(c.modelId);
  });

  // ---------------------------------------------------------------- AC-8

  test('AC-8 Masking: ID, phone and bank numbers planted in an onboarding lookup reach neither the model, the answer text, the chat rows nor the audit row', () => {
    test.setTimeout(120_000);
    // The onboarding sanitiser's forms (pii-sanitiser.mjs: an SA ID, a 10-digit phone, an account number), planted in what the Agent API
    // answers for one person, and echoed by the model in its answer. The question itself carries none.
    const ID = '9803145800083';
    const PHONE = '0821234567';
    const BANK = '62123456789';
    // Planted in fields the person facts pass on to the model (CHAT-09: job title, department, HR partner, risk reason), so the masking
    // is what keeps them out, not the shaping.
    const planted = { employee: { employee_id: 'EMP-MASK', first_name: 'Masego', last_name: 'Plantedrow', email: 'masego@sunbird.example', job_title: `Clerk ID ${ID}`,
      department: `Finance phone ${PHONE}`, hr_staff_name: `Lebo account ${BANK}`, risk_band: 'MEDIUM', risk_reason: `ID ${ID} phone ${PHONE} account ${BANK}`,
      step: 'DOCUMENTS', tenant_id: A } };
    const o: AskOpts = {
      tables: world(), question: 'What do we hold for Masego?',
      fetch: agentApi([{ method: 'GET', url: '/agent/v1/employees/EMP-MASK', status: 200, json: planted }]),
      bedrock: { intent: 'TOOL_REQUIRED', answers: [{ tool: { name: 'get_employee', input: { id: 'EMP-MASK' } } }, { text: `Masego's ID is ${ID}, phone ${PHONE}, bank ${BANK}.` }] },
    };
    const { n, t } = twin(o);
    noThrow(t, 'the planted lookup');
    expect(t.status, `the planted lookup: 200 (${WHAT(t)})`).toBe(200);
    const toModel = JSON.stringify(answerCalls(t).map((c) => c.body?.messages));
    expect(toModel, 'the model got the lookup (so this check looks at something: the last name is not in the question)').toContain('Plantedrow');
    expect(toModel, 'and the planted fields reached it, masked (so the masking is what is checked)').toMatch(/Clerk ID|Finance phone|Lebo account/);
    for (const v of [ID, PHONE, BANK]) {
      notIn(toModel, v, `the model is never sent ${v}`);
      notIn(JSON.stringify([t.json?.message, t.json?.blocks]), v, `the answer text never shows ${v}`);
    }
    const RUN = /\d(?:[\s\-.]{0,3}\d){5,}/g;
    const chatText = rows(t, CHATS).filter((r) => String(r['sk']).startsWith('MSG#') || String(r['sk']).startsWith('CHAT#')).map((r) => [r['title'], r['text']].filter(Boolean).join(' ')).join(' | ');
    expect(chatText, 'the chat rows were written (so this check looks at something)').toContain('Masego');
    expect.soft(chatText.match(RUN) ?? [], 'no run of six or more digits, however spaced, in the stored chat').toEqual([]);
    const audit = rows(t, TABLE.one.audit);
    expect(audit.length, 'one audit row in the one program\'s own audit table').toBe(1);
    const auditText = JSON.stringify(['promptSummary', 'responseSummary', 'tool_outputs_raw'].map((k) => audit[0]?.[k])).replace(/"called_at\\?":\\?"[^"\\]*\\?"/g, '');
    expect.soft(auditText.match(RUN) ?? [], 'no run of six or more digits, however spaced, in the audit row').toEqual([]);
    expect.soft(answerOf(t), 'the answer is nalekoAiChat\'s').toEqual(answerOf(n));
    expect.soft(modelOf(t), 'the model requests are nalekoAiChat\'s').toEqual(modelOf(n));
    expect.soft(rowsOf(t, CHATS), 'the chat rows are nalekoAiChat\'s').toEqual(rowsOf(n, CHATS));
    expect.soft(auditOf(t, TABLE.one.audit), 'the audit row is nalekoAiChat\'s').toEqual(auditOf(n, TABLE.naleko.audit));
  });

  // ---------------------------------------------------------------- AC-9

  test('AC-9 nalekoAiChat is unchanged: it answers the AC-1 set as develop\'s copy does, and its eight old files still load and export what they did', () => {
    test.setTimeout(300_000);
    const base = baseFile('nalekoAiChat');
    for (const s of scenarios()) {
      const now = runScenario('naleko', s);
      const was = runScenario('naleko', s, base);
      noThrow(now, s.name);
      noThrow(was, `${s.name} (develop)`);
      expect.soft(now.status, `${s.name}: develop's status (${WHAT(now)})`).toBe(was.status);
      expect.soft(naPicture(now), `${s.name}: develop's body, chat rows, model requests, Agent API calls and audit`).toEqual(naPicture(was));
    }
    const baseDir = join(baseLambda(), 'nalekoAiChat');
    const old = readdirSync(baseDir).filter((f) => f.endsWith('.mjs') && f !== 'index.mjs').sort();
    expect(old.length, 'develop has nalekoAiChat files besides index.mjs').toBeGreaterThan(0);
    for (const f of old) {
      const file = join(LAMBDA, 'nalekoAiChat', f);
      expect.soft(existsSync(file), `nalekoAiChat/${f} is still there`).toBe(true);
      if (!existsSync(file)) continue;
      const was = exportsOf(join(baseDir, f));
      const now = exportsOf(file);
      for (const [name, kind] of Object.entries(was)) expect.soft(now[name], `nalekoAiChat/${f} still exports ${name} (a ${kind})`).toBe(kind);
    }
    expect.soft(Object.keys(exportsOf(NALEKO)), 'nalekoAiChat/index.mjs is still the handler').toContain('handler');
  });

  // ---------------------------------------------------------------- AC-10

  test('AC-10 Terraform: the ai_chat function gains exactly the onboarding settings, by reference; one new policy with one statement; founding_tenant_id with the prod default, set on dev', () => {
    const tfDir = join(REPO, 'talent-flow-infra');
    const text = readdirSync(tfDir).filter((f) => f.endsWith('.tf')).map((f) => readFileSync(join(tfDir, f), 'utf8')).join('\n');
    const fn = blockOf(text, 'resource', 'aws_lambda_function', 'ai_chat');
    expect(fn, 'aws_lambda_function.ai_chat is there').toBeTruthy();
    const vars = envOf(fn!);
    const base = developBase();
    expect(base, 'develop is known').not.toBe('');
    const baseText = gitText(base, 'talent-flow-infra', '.tf');
    const baseVars = envOf(blockOf(baseText, 'resource', 'aws_lambda_function', 'ai_chat') ?? '');
    const added = Object.keys(vars).filter((k) => !(k in baseVars)).sort();
    const landed = gitHas(base, 'pepla-web/e2e/acceptance/nh-306.spec.ts');
    const ONB = ['AGENT_TENANT_ID', 'ONBOARDING_AGENT_API_BASE_URL', 'ONBOARDING_AGENT_API_KEY_SECRET_NAME', 'ONBOARDING_MODEL_ALIASES', 'ONBOARDING_MODEL_FAST', 'ONBOARDING_MODEL_SMART'];
    if (!landed) expect.soft(added, 'the settings added to ai_chat are exactly rule 6\'s six').toEqual(ONB);
    // NH-450 (child lock nh-306.2): BEDROCK_MODEL_SMART may move from local.tf_model_smart to local.tf_model_fast_global and nothing else; nh-450.spec.ts judges it.
    for (const [k, v] of Object.entries(baseVars)) if (!isNh450SmartMove(k, vars[k], v)) expect.soft(vars[k], `the existing setting ${k} is unchanged`).toBe(v);
    const squash = (s: string | undefined) => (s ?? '').replace(/\s+/g, '');
    expect.soft(squash(vars['ONBOARDING_MODEL_FAST']), 'ONBOARDING_MODEL_FAST is local.tf_model_fast_global (Haiku)').toBe('local.tf_model_fast_global');
    expect.soft(squash(vars['ONBOARDING_MODEL_SMART']), 'ONBOARDING_MODEL_SMART is local.tf_model_fast_global (Haiku, as nalekoAiChat today)').toBe('local.tf_model_fast_global');
    expect.soft(squash(vars['ONBOARDING_AGENT_API_KEY_SECRET_NAME']), 'ONBOARDING_AGENT_API_KEY_SECRET_NAME is the naleko key').toBe('"naleko/agent/api-key"');
    expect.soft(squash(vars['ONBOARDING_AGENT_API_BASE_URL']), 'ONBOARDING_AGENT_API_BASE_URL is built from var.naleko_agent_api_id').toBe('"https://${var.naleko_agent_api_id}.execute-api.af-south-1.amazonaws.com"');
    expect.soft(squash(vars['AGENT_TENANT_ID']), 'AGENT_TENANT_ID is var.founding_tenant_id').toBe('var.founding_tenant_id');
    expect.soft(squash(vars['ONBOARDING_MODEL_ALIASES']), 'ONBOARDING_MODEL_ALIASES names the onboarding fast model by reference, no quoted id').toMatch(/^jsonencode\(\{.*local\.tf_model_fast_global.*\}\)$/);
    for (const k of ONB) notIn(vars[k] ?? '', /anthropic\.|claude-|sonnet|haiku/i, `${k} quotes no model id`);
    for (const bare of ['MODEL_FAST', 'MODEL_SMART', 'MODEL_ALIASES', 'AGENT_API_BASE_URL', 'PROMPT_CACHE_TABLE', 'RATE_LIMIT_TABLE', 'AGENT_AUDIT_TABLE', 'LEGACY_TENANT_ID']) {
      expect.soft(bare in vars, `ai_chat has no bare ${bare} (rule 6, D-306.7)`).toBe(false);
    }
    // The new policy: one statement, GetSecretValue on the naleko key only. Develop's policies on the role are unchanged.
    const policiesOf = (t: string) => allBlocks(t, 'resource', 'aws_iam_role_policy').filter((b) => /\brole\s*=\s*aws_iam_role\.ai_chat\.(id|name)\b/.test(b.body));
    const now = policiesOf(text);
    const was = policiesOf(baseText);
    for (const p of was) expect.soft(now.some((m) => m.name === p.name && squash(m.body) === squash(p.body)), `the existing policy ${p.name} is unchanged`).toBe(true);
    const fresh = now.filter((p) => !was.some((w) => w.name === p.name));
    const mine = landed ? now.filter((p) => /naleko\/agent\/api-key/.test(p.body)) : fresh;
    expect(mine.length, landed ? 'the onboarding key policy is on the role' : 'exactly one new policy on the ai_chat role').toBe(1);
    const body = mine[0]!.body;
    const statements = (squash(body).match(/Effect="Allow"/g) ?? []).length + (squash(body).match(/Effect="Deny"/g) ?? []).length;
    expect.soft(statements, 'it has one statement').toBe(1);
    expect.soft([...body.matchAll(/"([a-z0-9-]+:[A-Za-z*]+)"/g)].map((m) => m[1]), 'its one action is secretsmanager:GetSecretValue').toEqual(['secretsmanager:GetSecretValue']);
    expect.soft(squash(body), 'on the naleko key\'s ARN pattern only').toContain('"arn:aws:secretsmanager:af-south-1:${var.aws_account_id}:secret:naleko/agent/api-key*"');
    notIn(body.replace(/api-key\*/g, ''), '*', 'no other "*" in it');
    notIn(body.toLowerCase(), 'kms', 'no KMS line');
    notIn(body, 'talent-flow/agent', 'not the Recruitment key');
    // The founding company setting: the prod default is infra's, dev sets infra's dev value.
    const infraVars = readFileSync(join(REPO, 'infra', 'variables.tf'), 'utf8');
    const prodDefault = /variable\s+"founding_tenant_id"\s*\{[^}]*?default\s*=\s*"(ten_[0-9a-z]{26})"/.exec(infraVars)?.[1];
    const tfVars = readFileSync(join(tfDir, 'variables.tf'), 'utf8');
    const founding = blockOf(tfVars, 'variable', 'founding_tenant_id');
    expect(founding, 'variable "founding_tenant_id" is in talent-flow-infra/variables.tf').toBeTruthy();
    const def = /default\s*=\s*"([^"]+)"/.exec(founding!)?.[1];
    expect.soft(def, 'its default is the prod founding company (infra/variables.tf\'s)').toBe(prodDefault);
    const dev = /^\s*founding_tenant_id\s*=\s*"([^"]+)"/m.exec(readFileSync(join(tfDir, 'env', 'dev.tfvars'), 'utf8'))?.[1];
    const infraDev = /^\s*founding_tenant_id\s*=\s*"(ten_[0-9a-z]{26})"/m.exec(readFileSync(join(REPO, 'infra', 'env', 'dev.tfvars'), 'utf8'))?.[1];
    expect.soft(dev, 'dev sets founding_tenant_id to dev\'s founding company (infra/env/dev.tfvars\'s)').toBe(infraDev);
    expect.soft(dev, 'and dev\'s is not prod\'s').not.toBe(def);
    // The pins checker (LOCK-PINS): the IAM lines are declared in allow/nh-306.json.
    const decl = JSON.parse(readFileSync(join(REPO, 'pepla-web', 'e2e', 'acceptance', 'allow', 'nh-306.json'), 'utf8'));
    expect.soft(decl.card, 'allow/nh-306.json is this card\'s declaration').toBe('nh-306');
    const iam = (decl.iam ?? []).map((l: any) => l.line);
    expect.soft(iam.filter((l: string) => /^Allow /.test(l)), 'it declares the one grant').toEqual(['Allow secretsmanager:GetSecretValue arn:aws:secretsmanager:af-south-1:${var.aws_account_id}:secret:naleko/agent/api-key* null']);
    expect.soft((decl.iam ?? []).every((l: any) => String(l.role).startsWith('talent-flow-infra/aws_iam_role_policy.')), 'every declared line is the new policy\'s').toBe(true);
    expect.soft(decl.files ?? [], 'it declares no watched file change').toEqual([]);
  });

  // ---------------------------------------------------------------- AC-11

  test('AC-11 Only these files change, the old folder holds only re-exports, and every package the moved code imports ships with talentFlowAiChat', () => {
    const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
    const base = developBase();
    expect(base, 'develop is known').not.toBe('');
    // nh-306's own change only: once this file is on develop, later cards may change these folders.
    if (!gitHas(base, 'pepla-web/e2e/acceptance/nh-306.spec.ts')) {
      const changed = git('diff', '--name-only', '--no-renames', base, 'HEAD', '--', '.').split('\n').filter(Boolean);
      const ALLOWED = [
        /^lambda\/talentFlowAiChat\//, /^lambda\/nalekoAiChat\//, /^lambda\/shared\/batsi-onboarding\//,
        // T-306.11: the moved code's packages may be added to lambda/shared's own test packages (unit tests resolve them from there).
        /^lambda\/shared\/package(-lock)?\.json$/,
        /^talent-flow-infra\/(talent-flow-lambdas|talent-flow-iam|variables)\.tf$/, /^talent-flow-infra\/env\/(dev|prod)\.tfvars$/,
        /^pepla-web\/e2e\/acceptance\//, /^scripts\/ci\/acceptance-spec-seconds\.json$/,
      ];
      expect.soft(changed.filter((f) => !ALLOWED.some((re) => re.test(f))), 'no file outside the card\'s folders changes (not infra/, not pepla-web/src/, not the other shared files)').toEqual([]);
      for (const f of ['lambda/shared/ai-guard.mjs', 'lambda/shared/ask-batsi-chats.mjs']) expect.soft(changed, `${f} is unchanged`).not.toContain(f);
    }
    // nalekoAiChat: index.mjs stays the handler; every other file is only a re-export of the shared copy.
    const nalekoDir = join(LAMBDA, 'nalekoAiChat');
    for (const f of readdirSync(nalekoDir).filter((x) => x.endsWith('.mjs') && x !== 'index.mjs')) {
      const code = readFileSync(join(nalekoDir, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '').trim();
      expect.soft(code, `nalekoAiChat/${f} only re-exports the shared copy`).toMatch(new RegExp(`^(export \\* from '\\.\\./shared/batsi-onboarding/${f.replace('.', '\\.')}';\\s*)+$`));
    }
    // The moved code: no import of another function's folder; every package it imports is in talentFlowAiChat/package.json and its lock.
    const files = mjsUnder(SHARED_ONB);
    expect(files.length, 'lambda/shared/batsi-onboarding/ holds the moved code').toBeGreaterThanOrEqual(8);
    const pkg = JSON.parse(readFileSync(join(LAMBDA, 'talentFlowAiChat', 'package.json'), 'utf8'));
    const lock = JSON.parse(readFileSync(join(LAMBDA, 'talentFlowAiChat', 'package-lock.json'), 'utf8'));
    const listed = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
    for (const file of [...files, join(LAMBDA, 'talentFlowAiChat', 'index.mjs')]) {
      for (const spec of importsOf(file)) {
        const where = `${file.slice(REPO.length + 1)} imports ${spec}`;
        if (spec.startsWith('.')) {
          // The build packs a function's own folder and lambda/shared only (scripts/ci/build-lambdas.py).
          const target = resolve(dirname(file), spec);
          const inside = [join(LAMBDA, 'shared') + sep, ...(file.startsWith(SHARED_ONB) ? [] : [join(LAMBDA, 'talentFlowAiChat') + sep])];
          expect.soft(inside.some((d) => target.startsWith(d)), `${where}: inside lambda/shared${file.startsWith(SHARED_ONB) ? '' : ' or its own folder'}, never another function's folder`).toBe(true);
        }
        notIn(spec, /nalekoAiChat/, `${where}: never nalekoAiChat's folder`);
        const p = packageOf(spec);
        if (!p) continue;
        expect.soft(p in listed, `${where}: ${p} is in talentFlowAiChat/package.json`).toBe(true);
        expect.soft(Boolean(lock.packages?.[`node_modules/${p}`]), `${where}: ${p} is in talentFlowAiChat/package-lock.json`).toBe(true);
        if (!p.startsWith('@aws-sdk/')) expect.soft(p in (pkg.dependencies ?? {}), `${where}: ${p} is a dependency (shipped), not a dev one`).toBe(true);
      }
    }
  });
});

// ---------------------------------------------------------------- AC-12 (pepla-dev)

test('AC-12 On pepla-dev: the seeded HR login of the founding company gets today\'s answer from the Recruitment door @pepla-dev', async ({ page }, testInfo) => {
  test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers the doors in AC-1 to AC-7.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'pepla-dev: once, at one width.');
  test.setTimeout(3 * 60_000);
  const env = (k: string) => process.env[k] ?? '';
  const { devEnv } = await import('./support/ten-02/dev');
  const { region, clientId } = devEnv();
  const agent = env('E2E_AGENT_API_URL').replace(/\/+$/, '');
  expect(agent, 'the agent API address is set (E2E_AGENT_API_URL)').toMatch(/^https:\/\//);
  expect(env('E2E_HR_EMAIL') && env('E2E_HR_PASSWORD'), 'the HR test login is set').toBeTruthy();
  const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
    headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
    data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: env('E2E_HR_EMAIL'), PASSWORD: env('E2E_HR_PASSWORD') } }),
  });
  expect(r.status(), 'the HR robot signs in at Cognito').toBe(200);
  const token = ((await r.json()) as any).AuthenticationResult.IdToken as string;
  const res = await page.request.post(`${agent}/agent/v1/talentflow/chat`, {
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, data: { message: 'Which candidates are waiting on me?', templateId: 'freeform' }, failOnStatusCode: false,
  });
  expect(res.status(), 'the Recruitment door answers the HR robot (a Recruiter): 200').toBe(200);
  const body = (await res.json()) as any;
  expect([body.message, body.status], 'with today\'s AI-skipped answer (no model call)').toEqual([AI_SKIPPED_LABEL, 'AI_DISABLED']);
});

// ---------------------------------------------------------------- helpers

/** The `<kind> "<type>" "<name>" { ... }` block body (braces matched), or `<kind> "<name>" { ... }` for a variable. */
function blockOf(text: string, kind: string, type: string, name?: string): string | undefined {
  const head = name === undefined ? `${kind}\\s+"${type}"\\s*\\{` : `${kind}\\s+"${type}"\\s+"${name}"\\s*\\{`;
  const m = new RegExp(head).exec(text);
  if (!m) return undefined;
  let depth = 1;
  let i = m.index + m[0].length;
  for (; i < text.length && depth > 0; i++) { if (text[i] === '{') depth++; else if (text[i] === '}') depth--; }
  return text.slice(m.index + m[0].length, i - 1);
}
function allBlocks(text: string, kind: string, type: string): { name: string; body: string }[] {
  const out: { name: string; body: string }[] = [];
  const re = new RegExp(`${kind}\\s+"${type}"\\s+"([^"]+)"\\s*\\{`, 'g');
  for (let m = re.exec(text); m; m = re.exec(text)) out.push({ name: m[1]!, body: blockOf(text.slice(m.index), kind, type, m[1]!) ?? '' });
  return out;
}
/** The `environment { variables = { ... } }` of a function block: name -> value text (comments dropped). */
function envOf(fnBody: string): Record<string, string> {
  const clean = fnBody.replace(/#[^\n]*/g, '');
  const m = /\benvironment\s*\{/.exec(clean);
  if (!m) return {};
  let depth = 1;
  let i = m.index + m[0].length;
  for (; i < clean.length && depth > 0; i++) { if (clean[i] === '{') depth++; else if (clean[i] === '}') depth--; }
  const out: Record<string, string> = {};
  for (const line of clean.slice(m.index + m[0].length, i - 1).split('\n')) {
    const v = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.+?)\s*$/.exec(line);
    if (v) out[v[1]!] = v[2]!;
  }
  return out;
}
function gitText(rev: string, dir: string, ext: string): string {
  const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return git('ls-tree', '--name-only', rev, `${dir}/`).split('\n').filter((f) => f.endsWith(ext)).map((f) => git('show', `${rev}:${f}`)).join('\n');
}
function gitHas(rev: string, path: string): boolean {
  try { execFileSync('git', ['cat-file', '-e', `${rev}:${path}`], { cwd: REPO, stdio: 'ignore' }); return true; } catch { return false; }
}
