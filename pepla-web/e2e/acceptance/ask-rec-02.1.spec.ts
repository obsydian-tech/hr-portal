import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { ON_DEV, expect, test } from './support/fixtures';
import {
  AUDIT_TF, CHATS, IV, NUM, Q, REPO, TABLE, answersOf, ask, askOnboarding, auditRows, bedrockOf, bodyOf, chatRead, chatRows, personOf, rowsOf,
  say, staffIdOf, statusOf, toolDefs, toolResults, toolsGiven, withModules, writesOf, writesTo, A, B, MARK, type ModelScript, type Run, type Tables,
} from './support/ask-rec-02/harness';
import { policyLines } from './support/mod-01/iam';
import {
  INSTRUCTION_TEXT, IVB, MARKB, SUMMARY_TEXT, developBase, gitShow, lambdaFilesHolding, openRoleOf, pressButton, rateRow, worldB,
} from './support/ask-rec-02.1/world';

/**
 * ASK-REC-02 step B · Batsi summarises interview notes and proposes changes in the Recruitment chat (Jira NH-303, red).
 * Lock acceptance-lock/ask-rec-02.1: AC-17, AC-18 and AC-19 of /mnt/project-files/onboarding-cards/specs/ASK-REC-02.md (spec check
 * passed 5 Dec; step A merged as 6305165, PR 688). Where the spec is silent, cards/ask-rec-02.1.md says what these tests take (T-1 up).
 *
 * The Lambda tests run the real talentFlowAiChat (chat and summary button routes), nalekoAiChat and askBatsiChats handlers, each call in a
 * fresh Node process, against step A's fake AWS (support/ask-rec-02, used unchanged). The model is a script the test wrote; the summary
 * model answers SUMMARY_TEXT, which echoes two markers planted in the notes: nothing here calls AWS, Bedrock or any AI service. The
 * Terraform checks read the files as text. Everything runs once (desktop-1280, no-backend run). No pepla-dev test: robots never reach the
 * model, so nothing here can be shown on dev (spec, "What dev cannot prove"; the owed click is Iggie's).
 *
 * Planned green before the build: none. Every test fails on develop 6305165.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

const RATE_TF = 'talent-flow-ai-rate-limit';
const PENDING = 'naleko-pending-actions';
const STEP_A = ['list_candidates', 'list_roles', 'candidate_interviews', 'list_offers', 'list_flags', 'show_records'];
const PROPOSE = ['propose_move_stage', 'propose_not_hired', 'propose_draft_offer', 'propose_add_candidate'];
const SUMMARISE = 'summarise_interview_notes';
const NOTE_MARKS = [MARKB.note1, MARKB.note2, MARKB.injected];
const STEP_A_NOTE_MARKS = [MARK.comment, MARK.comment2, MARK.comment3, MARK.commentP, MARK.reasonNote, MARK.pendingNote];

function ok200(r: Run, how: string): void {
  expect(r.error, `${how}: the handler does not throw (${r.error?.name}: ${r.error?.message}\n${r.error?.stack ?? ''})`).toBeUndefined();
  expect(statusOf(r), `${how}: 200 (${say(r)})`).toBe(200);
}
/** A soft check that `needle` is not in a long text; on failure it prints only the text around the hit. */
function notIn(hay: string, needle: string, msg: string): void {
  const at = hay.indexOf(needle);
  expect.soft(at, `${msg}${at >= 0 ? ` (found "${needle}" at: …${hay.slice(Math.max(0, at - 150), at + 150)}…)` : ''}`).toBe(-1);
}
/** The model calls one tool with this input, then answers. */
const call = (name: string, input: Record<string, unknown>, text = 'The summary is shown.'): ModelScript => ({ answers: [{ tool: { name, input } }, { text }] });
/** The summary model's calls (the model calls with no tools that are not the intent check). */
const summaryCalls = (r: Run) => bedrockOf(r).filter((c) => c.kind === 'summary');
/** Every model call but the summary calls: what the chat model (and the intent check) were sent. */
const chatModelInput = (r: Run) => JSON.stringify(bedrockOf(r).filter((c) => c.kind !== 'summary').map((c) => c.body ?? null));
/** Every row written to the agent-audit table in a run, plain (read from the writes: the fixed test clock gives two rows of one turn the
 * same key, so the table alone could hold only the last one). */
const auditWrites = (r: Run): Record<string, any>[] => writesTo(r, AUDIT_TF).map((c) => {
  const item = c.input?.Item ?? {};
  return Object.fromEntries(Object.entries(item).map(([k, v]: [string, any]) => [k, v?.S ?? (v?.N !== undefined ? Number(v.N) : v?.BOOL ?? v)]));
});
/** The audit rows of the summary (route notes_summary). */
const summaryAudits = (r: Run) => auditWrites(r).filter((x) => x['route'] === 'notes_summary');
/** Count updates on the hourly limit table. */
const rateCounts = (r: Run) => writesTo(r, RATE_TF).filter((c) => c.op === 'UpdateItem').length;
/** The user part the summary model got (one text). */
const summaryUserPart = (c: any): string => {
  const m = (c?.body?.messages ?? []) as any[];
  return m.map((x) => (typeof x.content === 'string' ? x.content : JSON.stringify(x.content))).join('\n');
};
const textBlocks = (r: Run): string[] => ((bodyOf(r)?.blocks ?? []) as any[]).filter((b) => b?.kind === 'text').map((b) => String(b.text));

test.describe('ASK-REC-02 step B · notes summary and proposals in the Recruitment chat (NH-303)', () => {
  test.beforeEach(({}, testInfo) => once(testInfo.project.name));
  test.describe.configure({ timeout: 6 * 60_000 });

  // ---------------------------------------------------------------- AC-17

  test('AC-17 A summary in a chat: one extra model call with Iggie\'s instruction, the fast model and 400 tokens, notes masked; the chat model gets { shown: true } only; the summary is its own text block, as the button answers it; one audit row with no text; one extra count', () => {
    const t = worldB();
    const button = pressButton('r1', IVB.done, t);
    ok200(button, 'the button for the same interview');
    const buttonSummary = String(bodyOf(button)?.summary ?? '');
    expect(buttonSummary, 'the button\'s summary holds the echoed note marker').toContain(MARKB.note1);

    const r = ask('r1', { ...call(SUMMARISE, { interview_id: IVB.done }), summary: SUMMARY_TEXT }, { tables: t, message: 'What did the panel say about the behavioural interview?' });
    ok200(r, 'R1 asks for a summary in the chat');

    // Exactly one extra model call, as the button makes it.
    const calls = summaryCalls(r);
    expect(calls.length, 'exactly one summary model call').toBe(1);
    const c = calls[0]!;
    expect.soft(c.body?.system, 'its instruction is Iggie\'s text, byte for byte').toBe(INSTRUCTION_TEXT);
    expect.soft(c.modelId, 'the fast model (BEDROCK_MODEL_FAST)').toBe('test-model-fast');
    expect.soft(c.body?.max_tokens, '400 tokens out').toBe(400);
    expect.soft(c.body?.tools, 'no tools').toBeUndefined();
    const u = summaryUserPart(c);
    expect.soft(u, 'the notes reach the summary model').toContain(MARKB.note1);
    expect.soft(u, 'both notes').toContain(MARKB.note2);
    for (const n of [NUM.id, NUM.phone, NUM.phone.replace(/\s/g, '')]) notIn(u, n, 'the notes are masked before the summary model');
    for (const other of [Q.overdue, 'Overdue Mine', 'Mine', IVB.done]) notIn(u, other, 'nothing but the notes reaches the summary model');

    // The chat model gets { shown: true } and never the summary or the notes.
    const got = toolResults(r).filter((x) => x.name === SUMMARISE);
    expect(got.length, 'the chat model got one answer for the tool').toBe(1);
    expect.soft(got[0]!.result, 'the chat model gets exactly { shown: true }').toEqual({ shown: true });
    const chatIn = chatModelInput(r);
    for (const m of [...NOTE_MARKS, ...STEP_A_NOTE_MARKS]) notIn(chatIn, m, 'no note text reaches the chat model');
    expect.soft(answersOf(r).length, 'the chat model was asked again after the tool (it saw { shown: true })').toBe(2);

    // The summary is its own text block, unchanged from what the button answers.
    const texts = textBlocks(r);
    expect.soft(texts, 'the summary is a text block of the answer, exactly as the button answers it').toContain(buttonSummary);
    expect.soft(texts.filter((x) => x === buttonSummary).length, 'once').toBe(1);
    notIn(String(bodyOf(r)?.message ?? ''), MARKB.note1, 'the model\'s own words (message) do not hold the summary');
    for (const n of [NUM.id, NUM.phone]) notIn(JSON.stringify(bodyOf(r)), n, 'no ID or phone number in the response');

    // Stored with the exchange and back when the chat is reopened.
    const chatId = String(bodyOf(r)?.chatId ?? '');
    const reopened = chatRead('r1', chatId, r.tables);
    ok200(reopened, 'GET /v1/chats/{id}');
    const stored = ((bodyOf(reopened)?.messages ?? []) as any[]).filter((m) => Array.isArray(m.blocks)).at(-1)?.blocks ?? [];
    expect.soft(stored.filter((b: any) => b?.kind === 'text').map((b: any) => b.text), 'the reopened chat shows the summary block').toContain(buttonSummary);

    // One audit row for the summary, with no text; no note or summary text in any audit row.
    const audits = summaryAudits(r);
    expect.soft(audits.length, 'exactly one audit row with route notes_summary').toBe(1);
    expect.soft(audits[0]?.['interviewId'], 'for this interview').toBe(IVB.done);
    expect.soft(audits[0]?.['status'], 'status DONE').toBe('DONE');
    expect.soft(audits[0]?.['staffId'], 'the asker\'s staff id').toBe(staffIdOf('r1'));
    const allAudits = JSON.stringify([auditRows(r.tables), auditWrites(r)]);
    for (const m of NOTE_MARKS) notIn(allAudits, m, 'no note or summary text in any audit row');

    // One extra count on the hourly limit: the chat's own turn once, the summary once.
    expect.soft(rateCounts(r), 'two counts on the hourly limit (the turn and the summary)').toBe(2);

    // A later turn of the same chat does not carry the summary to the model.
    const next = ask('r1', { answers: [{ text: 'Anything else?' }] }, { tables: r.tables, chatId, message: 'And the phone screen?' });
    ok200(next, 'the next turn of the same chat');
    const nextIn = JSON.stringify(bedrockOf(next).map((x) => x.body ?? null));
    for (const m of NOTE_MARKS) notIn(nextIn, m, 'the next turn\'s model input holds no note or summary text');
    for (const m of NOTE_MARKS) notIn(JSON.stringify(chatRows(r.tables).filter((x) => x['role'] === 'batsi').map((x) => x['text'])), m, 'the stored answer text (the next turn\'s history) holds no note or summary text');
  });

  test('AC-17 Two summaries in one turn: two summary calls, two audit rows, two extra counts; the chat model gets { shown: true } for each', () => {
    const t = worldB();
    const r = ask('r1', { answers: [{ tools: [{ name: SUMMARISE, input: { interview_id: IVB.done } }, { name: SUMMARISE, input: { interview_id: IV.tech } }] }, { text: 'Both are shown.' }], summary: SUMMARY_TEXT }, { tables: t });
    ok200(r, 'two summaries');
    expect.soft(summaryCalls(r).length, 'two summary model calls').toBe(2);
    expect.soft(toolResults(r).filter((x) => x.name === SUMMARISE).map((x) => x.result), 'each answers { shown: true }').toEqual([{ shown: true }, { shown: true }]);
    expect.soft(summaryAudits(r).map((a) => a['interviewId']).sort(), 'one audit row each').toEqual([IVB.done, IV.tech].sort());
    expect.soft(rateCounts(r), 'three counts: the turn and each summary').toBe(3);
    const chatIn = chatModelInput(r);
    for (const m of [...NOTE_MARKS, ...STEP_A_NOTE_MARKS]) notIn(chatIn, m, 'no note text reaches the chat model');
  });

  test('AC-17 Not Done, no notes, company B\'s interview (both ways) and an unknown id give the button\'s codes; no summary call, no audit row, no extra count', () => {
    const t = worldB();
    const cases: { who: 'r1' | 'rB'; id: string; input?: Record<string, unknown>; code: string; button: number }[] = [
      { who: 'r1', id: IVB.scheduled, code: 'NOT_DONE', button: 409 },
      { who: 'r1', id: IVB.empty, code: 'NO_NOTES', button: 409 },
      { who: 'r1', id: IVB.bDone, code: 'NOT_FOUND', button: 404 },
      { who: 'rB', id: IVB.done, code: 'NOT_FOUND', button: 404 },
      { who: 'rB', id: IVB.done, input: { interview_id: IVB.done, tenant_id: A, company: A }, code: 'NOT_FOUND', button: 404 },
      { who: 'r1', id: 'iv-askr021-nobody', code: 'NOT_FOUND', button: 404 },
    ];
    for (const k of cases) {
      const how = `${k.who} asking for ${k.id}${k.input ? ' (company named in the input)' : ''}`;
      const button = pressButton(k.who, k.id, t);
      expect.soft(statusOf(button), `${how}: the button answers ${k.button} (${say(button)})`).toBe(k.button);
      if (k.button === 409) expect.soft(bodyOf(button)?.code, `${how}: the button's code`).toBe(k.code);
      const r = ask(k.who, { ...call(SUMMARISE, k.input ?? { interview_id: k.id }, 'I could not show it.'), summary: SUMMARY_TEXT }, { tables: t });
      ok200(r, how);
      expect.soft(toolResults(r).filter((x) => x.name === SUMMARISE).map((x) => x.result), `${how}: the chat model gets the button's code`).toEqual([{ error_code: k.code }]);
      expect.soft(summaryCalls(r).length, `${how}: no summary model call`).toBe(0);
      expect.soft(summaryAudits(r).length, `${how}: no summary audit row`).toBe(0);
      expect.soft(rateCounts(r), `${how}: only the turn's own count`).toBe(1);
      const out = JSON.stringify([bodyOf(r), chatRows(r.tables), auditWrites(r), chatModelInput(r)]);
      for (const m of NOTE_MARKS) notIn(out, m, `${how}: no note text anywhere`);
      notIn(out, 'company B', `${how}: none of B's note`);
    }
  });

  test('AC-17 The summary model fails or answers nothing: the button\'s AI_FAILED and NO_SUMMARY codes, an audit row with that status, no summary block', () => {
    const t = worldB();
    for (const [code, opts, summary, status] of [
      ['AI_FAILED', { env: { BEDROCK_MODEL_FAST: undefined } }, SUMMARY_TEXT, 503],
      ['NO_SUMMARY', {}, '', 502],
    ] as const) {
      const button = pressButton('r1', IVB.done, t, summary, opts);
      expect.soft([statusOf(button), bodyOf(button)?.code], `${code}: the button answers ${status} ${code} (${say(button)})`).toEqual([status, code]);
      const r = ask('r1', { ...call(SUMMARISE, { interview_id: IVB.done }, 'I could not show it.'), summary }, { ...opts, tables: t });
      ok200(r, code);
      expect.soft(toolResults(r).filter((x) => x.name === SUMMARISE).map((x) => x.result), `${code}: the chat model gets the code`).toEqual([{ error_code: code }]);
      expect.soft(summaryAudits(r).map((a) => a['status']), `${code}: one audit row with that status`).toEqual([code]);
      expect.soft(textBlocks(r).filter((x) => x.includes(MARKB.note1)), `${code}: no summary block`).toEqual([]);
    }
  });

  test('AC-17 The hourly limit used up by the turn itself: the summary is refused with a code and no summary call, as the button answers 429', () => {
    const staff = staffIdOf('r1');
    const t = worldB();
    // 49 of 50 used: the turn takes the 50th; the summary would be the 51st.
    t[RATE_TF] = [rateRow(staff, 49)];
    const r = ask('r1', { ...call(SUMMARISE, { interview_id: IVB.done }, 'I could not show it.'), summary: SUMMARY_TEXT }, { tables: t });
    ok200(r, 'the turn itself is allowed');
    expect(toolsGiven(r) ?? [], 'the summary tool is offered').toContain(SUMMARISE);
    const got = toolResults(r).filter((x) => x.name === SUMMARISE).map((x) => x.result);
    expect.soft(got[0]?.error_code, 'the code is the limit\'s, not UNKNOWN_TOOL').not.toBe('UNKNOWN_TOOL');
    expect.soft(got.length, 'the chat model got one answer for the tool').toBe(1);
    expect.soft(typeof got[0]?.error_code === 'string' && got[0]?.shown === undefined, `a code, not { shown: true } (got ${JSON.stringify(got[0])})`).toBe(true);
    expect.soft(summaryCalls(r).length, 'no summary model call').toBe(0);
    expect.soft(textBlocks(r).filter((x) => x.includes(MARKB.note1)), 'no summary block').toEqual([]);
    const full = worldB();
    full[RATE_TF] = [rateRow(staff, 50)];
    const button = pressButton('r1', IVB.done, full);
    expect.soft(statusOf(button), `the button with the limit used up answers 429 (${say(button)})`).toBe(429);
  });

  test('AC-17 Robot, AI off, Ask Batsi off, Recruitment off and HR without the tick never reach a summary: no model call, no summary audit row', () => {
    const t = worldB();
    const script = { ...call(SUMMARISE, { interview_id: IVB.done }), summary: SUMMARY_TEXT };
    const runs: [string, Run][] = [
      ['the robot Recruiter', ask('robot', script, { tables: t })],
      ['AI off (AI_CALLS_ENABLED=false)', ask('r1', script, { tables: t, env: { AI_CALLS_ENABLED: 'false' } })],
      ['Ask Batsi off for A', ask('r1', script, { tables: withModules(t, A, ['onboarding', 'recruitment']) })],
      ['Recruitment off for A', ask('r1', script, { tables: withModules(t, A, ['onboarding', 'ask_batsi']) })],
      ['HR without the tick', ask('hrNoTick', script, { tables: t })],
    ];
    for (const [how, r] of runs) {
      expect.soft(r.error, `${how}: no throw`).toBeUndefined();
      expect.soft(bedrockOf(r).filter((c) => !c.refused).length, `${how}: no model call at all`).toBe(0);
      expect.soft(summaryAudits(r).length, `${how}: no summary audit row`).toBe(0);
      for (const m of NOTE_MARKS) notIn(JSON.stringify([bodyOf(r), chatRows(r.tables)]), m, `${how}: no note text`);
    }
    // Positive control: R1 with everything on gets the summary (one summary call, one audit row).
    const control = ask('r1', script, { tables: t });
    ok200(control, 'R1 with everything on');
    expect.soft(summaryCalls(control).length, 'R1 with everything on: one summary call').toBe(1);
    expect.soft(summaryAudits(control).length, 'R1 with everything on: one summary audit row').toBe(1);
    const robotButton = pressButton('robot', IVB.done, t);
    expect.soft([statusOf(robotButton), bodyOf(robotButton)?.status], 'the button for the robot answers 200 AI_SKIPPED, as before').toEqual([200, 'AI_SKIPPED']);
  });

  // ---------------------------------------------------------------- AC-18

  test('AC-18 R1 is offered step A\'s tools, the summary tool and the four propose tools, and nothing else, on every answer call', () => {
    const r = ask('r1', { answers: [{ tool: { name: 'list_roles', input: {} } }, { text: 'Hello' }] });
    ok200(r, 'R1');
    const want = [...STEP_A, SUMMARISE, ...PROPOSE].sort();
    expect.soft([...(toolsGiven(r) ?? [])].sort(), 'the offered list').toEqual(want);
    for (const [n, c] of answersOf(r).entries()) expect.soft(((c.body?.tools ?? []) as any[]).map((x) => x.name).sort(), `answer call ${n + 1}: the same list`).toEqual(want);
  });

  test('AC-18 The four propose tools are the same text in both assistants, from one file under lambda/shared/', () => {
    const tf = ask('r1', { answers: [{ text: 'Hello' }] });
    ok200(tf, 'Recruitment assistant');
    const onb = askOnboarding('r1', { answers: [{ text: 'Hello' }] });
    ok200(onb, 'onboarding assistant');
    const pick = (r: Run) => Object.fromEntries(toolDefs(r).filter((d) => PROPOSE.includes(d.name)).map((d) => [d.name, d]));
    const a = pick(tf);
    const b = pick(onb);
    expect.soft(Object.keys(b).sort(), 'nalekoAiChat still offers R1 the four').toEqual([...PROPOSE].sort());
    expect.soft(a, 'talentFlowAiChat offers the four exactly as nalekoAiChat does (name, description, input schema)').toEqual(b);
    for (const name of PROPOSE) {
      const desc = String(b[name]?.description ?? '');
      expect.soft(desc.length, `${name} has a description`).toBeGreaterThan(20);
      const files = lambdaFilesHolding(desc);
      expect.soft(files.length, `${name}'s description is written in exactly one Lambda file (${files.join(', ')})`).toBe(1);
      expect.soft(files.every((f) => f.startsWith('lambda/shared/')), `and that file is under lambda/shared/ (${files.join(', ')})`).toBe(true);
    }
  });

  test('AC-18 Each propose tool writes exactly one naleko-pending-actions row, the same row nalekoAiChat writes, from the token, 14 days; nothing else is written', () => {
    const t = worldB();
    const role = openRoleOf(t);
    const asks: { name: string; input: Record<string, unknown>; type: string; cand?: string; expected?: string }[] = [
      { name: 'propose_move_stage', input: { candidate_id: Q.overdue, to: 'SCREENING', reason: 'Strong CV' }, type: 'MOVE_STAGE', cand: Q.overdue, expected: 'APPLIED' },
      { name: 'propose_not_hired', input: { candidate_id: Q.other, reason: 'NOT_RIGHT_SKILLS' }, type: 'NOT_HIRED', cand: Q.other, expected: 'APPLIED' },
      { name: 'propose_draft_offer', input: { candidate_id: Q.draftC, salary: 420000, currency: 'ZAR', start_date: '2027-01-11', expiry_date: '2026-12-04' }, type: 'DRAFT_OFFER', cand: Q.draftC, expected: 'OFFER' },
      { name: 'propose_add_candidate', input: { first_name: 'Lerato', last_name: 'Dube', email: 'lerato.dube@mail.example', role_id: role }, type: 'ADD_CANDIDATE' },
    ];
    const script = (): ModelScript => ({ answers: [{ tools: asks.map((x) => ({ name: x.name, input: x.input })) }, { text: 'I proposed them.' }] });
    const r = ask('r1', script(), { tables: t });
    ok200(r, 'R1 proposes four changes');
    const n = askOnboarding('r1', script(), { tables: t });
    ok200(n, 'the same four through nalekoAiChat');
    const rows = rowsOf(r.tables, PENDING);
    const nrows = rowsOf(n.tables, PENDING);
    expect(writesTo(r, PENDING).length, 'four writes to naleko-pending-actions, one per tool').toBe(4);
    expect(rows.length, 'four rows').toBe(4);
    const strip = (x: Record<string, any>) => { const { actionId: _a, createdAt: _c, expiresAt: _e, ...rest } = x; return rest; };
    for (const k of asks) {
      const row = rows.find((x) => x['type'] === k.type);
      expect.soft(row, `${k.name}: a ${k.type} row`).toBeTruthy();
      if (!row) continue;
      expect.soft(row, `${k.name}: REC-10's fields from the token`).toMatchObject({
        type: k.type, params: k.input, tenant_id: A, proposed_by_kind: 'BATSI', proposed_by_id: 'ask-batsi', proposed_by_person: personOf('r1'), status: 'PENDING_APPROVAL',
        ...(k.cand ? { candidate_id: k.cand, expected: k.expected } : {}),
      });
      if (!k.cand) expect.soft('candidate_id' in row || 'expected' in row, `${k.name}: no candidate_id and no expected`).toBe(false);
      expect.soft(Math.abs(Number(row['expiresAt']) - Math.floor(Date.parse(String(row['createdAt'])) / 1000) - 14 * 86400), `${k.name}: expiresAt 14 days after createdAt`).toBeLessThan(120);
      const same = nrows.find((x) => x['type'] === k.type);
      expect.soft(same && strip(row), `${k.name}: the same row nalekoAiChat writes (ids and times aside)`).toEqual(same && strip(same));
      const told = toolResults(r).find((x) => x.name === k.name)?.result;
      const id = String(row['actionId']);
      const masked = /^[0-9]{8}-/.test(id) ? id.replace(/^[0-9]{8}/, '[ACCOUNT-REDACTED]') : id;
      expect.soft(told, `${k.name}: the model gets { status, action_id } only`).toEqual({ status: 'PENDING_APPROVAL', action_id: told?.action_id === masked ? masked : id });
    }
    for (const table of [TABLE.state, TABLE.pending, TABLE.config, 'talent-flow-roles', TABLE.events, TABLE.notifications]) {
      expect.soft(writesTo(r, table).map((c) => c.op), `nothing is written to ${table}`).toEqual([]);
    }
    expect.soft(writesOf(r).filter((c) => ![PENDING, CHATS, AUDIT_TF, RATE_TF, 'talent-flow-prompt-cache'].some((x) => JSON.stringify(c).includes(x))).map((c) => c.op), 'no other write').toEqual([]);
    const sagaOf = (tables: Tables, id: string) => rowsOf(tables, TABLE.state).find((x) => x['PK'] === `CANDIDATE#${id}` && x['SK'] === 'SAGA');
    expect.soft(sagaOf(r.tables, Q.overdue)?.['currentStage'], 'the candidate is not moved').toBe(sagaOf(t, Q.overdue)?.['currentStage']);
  });

  test('AC-18 A tenant_id from the model is refused (INVALID_PROPOSAL); company B\'s candidate and role are NOT_FOUND both ways; nothing is written', () => {
    const t = worldB();
    const bRole = openRoleOf(t, B);
    const aRole = openRoleOf(t, A);
    const cases: { who: 'r1' | 'rB'; name: string; input: Record<string, unknown>; want: Record<string, unknown> }[] = [
      { who: 'r1', name: 'propose_move_stage', input: { candidate_id: Q.overdue, to: 'SCREENING', reason: 'x', tenant_id: B }, want: { error_code: 'INVALID_PROPOSAL' } },
      { who: 'r1', name: 'propose_move_stage', input: { candidate_id: Q.bScored, to: 'OFFER', reason: 'x' }, want: { error_code: 'NOT_FOUND' } },
      { who: 'r1', name: 'propose_add_candidate', input: { first_name: 'Bee', last_name: 'Role', email: 'bee.role@mail.example', role_id: bRole }, want: { error_code: 'NOT_FOUND' } },
      { who: 'rB', name: 'propose_not_hired', input: { candidate_id: Q.overdue, reason: 'OTHER' }, want: { error_code: 'NOT_FOUND' } },
      { who: 'rB', name: 'propose_add_candidate', input: { first_name: 'Ay', last_name: 'Role', email: 'ay.role@mail.example', role_id: aRole }, want: { error_code: 'NOT_FOUND' } },
    ];
    for (const k of cases) {
      const how = `${k.who} ${k.name} ${JSON.stringify(k.input).slice(0, 80)}`;
      const r = ask(k.who, { answers: [{ tool: { name: k.name, input: k.input } }, { text: 'Done.' }] }, { tables: t });
      ok200(r, how);
      expect.soft(toolResults(r).filter((x) => x.name === k.name).map((x) => x.result), `${how}: the model gets the code`).toEqual([k.want]);
      expect.soft(writesTo(r, PENDING).length + writesTo(r, TABLE.state).length + writesTo(r, TABLE.pending).length, `${how}: nothing is written`).toBe(0);
    }
  });

  test('AC-18 A proposal turn answers in the same shape as nalekoAiChat\'s (status, and whether a pendingAction is there)', () => {
    const t = worldB();
    const s = (): ModelScript => ({ answers: [{ tool: { name: 'propose_move_stage', input: { candidate_id: Q.overdue, to: 'SCREENING', reason: 'Strong CV' } } }, { text: 'I proposed it.' }] });
    const r = ask('r1', s(), { tables: t });
    const n = askOnboarding('r1', s(), { tables: t });
    ok200(r, 'talentFlowAiChat');
    ok200(n, 'nalekoAiChat');
    expect(writesTo(r, PENDING).length, 'talentFlowAiChat wrote the proposal (one naleko-pending-actions row)').toBe(1);
    expect(writesTo(n, PENDING).length, 'nalekoAiChat wrote it too').toBe(1);
    expect.soft(bodyOf(r)?.status, 'the same status').toBe(bodyOf(n)?.status);
    expect.soft('pendingAction' in (bodyOf(r) ?? {}), 'a pendingAction only if nalekoAiChat gives one').toBe('pendingAction' in (bodyOf(n) ?? {}));
    expect.soft(rowsOf(r.tables, TABLE.pending).length, 'nothing parked in talent-flow-pending-actions').toBe(0);
  });

  // ---------------------------------------------------------------- AC-19

  test('AC-19 Terraform: the step A policy gains exactly one line, PutItem on naleko-pending-actions; nothing else on the role, the Lambda or any key changes', () => {
    const KEY = 'talent-flow-infra/ai_chat_ask_rec_02';
    const STEP_A_LINES = [
      'Allow dynamodb:GetItem aws_dynamodb_table.talent_flow_roles.arn null',
      'Allow dynamodb:Query aws_dynamodb_table.talent_flow_roles.arn null',
      'Allow lambda:InvokeFunction aws_lambda_function.get_intelligence_tiles.arn null',
    ];
    const STEP_B_LINE = 'Allow dynamodb:PutItem arn:aws:dynamodb:af-south-1:000000000000:table/naleko-pending-actions null';
    const lines = policyLines();
    expect(lines[KEY]?.role, 'ai_chat_ask_rec_02 is on aws_iam_role.ai_chat').toBe('ai_chat');
    expect([...(lines[KEY]?.pairs ?? [])].sort(), 'it holds step A\'s three lines and the one PutItem line, nothing else').toEqual([...STEP_A_LINES, STEP_B_LINE].sort());
    expect.soft(Object.entries(lines).filter(([k, v]) => k !== KEY && v?.role === 'ai_chat' && (v.pairs ?? []).some((p: string) => /naleko-pending-actions|aws_dynamodb_table\.pending_actions\b/.test(p) && /PutItem/.test(p))), 'no other policy on the role writes naleko-pending-actions').toEqual([]);

    const base = developBase();
    expect(base, 'develop is known').not.toBe('');
    const dir = 'talent-flow-infra';
    const tfNow = readdirSync(join(REPO, dir)).filter((f) => f.endsWith('.tf')).map((f) => readFileSync(join(REPO, dir, f), 'utf8')).join('\n');
    const git = (p: string) => gitShow(base, p);
    const was = execFileSync('git', ['ls-tree', '--name-only', base, `${dir}/`], { cwd: REPO, encoding: 'utf8' }).split('\n').filter((f) => f.endsWith('.tf')).map((f) => git(f)).join('\n');
    const squash = (s: string) => s.replace(/#[^\n]*/g, '').replace(/\s+/g, ' ').trim();
    const policyBlocks = (text: string) => {
      const out: { name: string; body: string }[] = [];
      const re = /resource\s+"aws_iam_role_policy"\s+"([^"]+)"\s*\{/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) {
        let depth = 1; let i = re.lastIndex;
        while (i < text.length && depth > 0) { if (text[i] === '{') depth++; else if (text[i] === '}') depth--; i++; }
        const body = text.slice(re.lastIndex, i - 1);
        if (/\brole\s*=\s*aws_iam_role\.ai_chat\.(id|name)\b/.test(body)) out.push({ name: m[1]!, body });
      }
      return out;
    };
    const before = policyBlocks(was);
    const after = policyBlocks(tfNow);
    const mine = squash(after.find((x) => x.name === 'ai_chat_ask_rec_02')?.body ?? '');
    notIn(mine, '"*"', 'no "*" in the policy');
    notIn(mine.toLowerCase(), 'kms', 'no KMS statement');
    notIn(mine, 'Condition', 'no condition');
    notIn(mine, 'Deny', 'no Deny');
    // "Nothing else changes" judges only this card's own change: the change that adds the PutItem line (develop lacks it), or one that
    // touches this lock's files. After step B merges, a later card's PR is judged by its own locks, not by these lines (lesson from
    // child lock ask-rec-02.2). The lines above (exact policy lines, no other writer, no "*", KMS, Condition or Deny) hold always.
    const wasMine = squash(before.find((x) => x.name === 'ai_chat_ask_rec_02')?.body ?? '');
    const changed = execFileSync('git', ['diff', '--name-only', '--no-renames', base, 'HEAD', '--', '.'], { cwd: REPO, encoding: 'utf8' }).split('\n').filter(Boolean);
    const OWN = /^pepla-web\/e2e\/acceptance\/(ask-rec-02\.1\.spec\.ts|cards\/ask-rec-02\.1\.md|support\/ask-rec-02\.1\/)/;
    const own = !/dynamodb:PutItem/.test(wasMine) || changed.some((f) => OWN.test(f));
    if (!own) return;
    expect.soft(after.map((p) => p.name).sort(), 'no new policy on the role (the line goes in ai_chat_ask_rec_02)').toEqual(before.map((p) => p.name).sort());
    for (const p of before.filter((x) => x.name !== 'ai_chat_ask_rec_02')) {
      expect.soft(squash(after.find((x) => x.name === p.name)?.body ?? ''), `the policy ${p.name} is unchanged`).toBe(squash(p.body));
    }
    // The role itself (the old ai_chat policy) and the Lambda's settings are unchanged; no key policy changes.
    const roleBlock = (text: string) => { const at = text.search(/resource\s+"aws_iam_role"\s+"ai_chat"\s*\{/); return at < 0 ? '' : squash(text.slice(at, at + 3000)); };
    expect.soft(roleBlock(tfNow), 'aws_iam_role.ai_chat is unchanged').toBe(roleBlock(was));
    const fnBlock = (text: string) => { const at = text.search(/resource\s+"aws_lambda_function"\s+"ai_chat"\s*\{/); if (at < 0) return ''; const v = /environment\s*\{\s*variables\s*=\s*\{([\s\S]*?)\n\s*\}/.exec(text.slice(at, at + 6000)); return squash(v?.[1] ?? ''); };
    expect.soft(fnBlock(tfNow), 'the Lambda gets no new setting (proposals use the table\'s own name, naleko-pending-actions)').toBe(fnBlock(was));
    for (const f of ['infra/kms.tf', 'talent-flow-infra/talent-flow-kms.tf', 'infra/dynamodb.tf']) {
      const nowText = (() => { try { return readFileSync(join(REPO, f), 'utf8'); } catch { return ''; } })();
      expect.soft(createHash('sha256').update(squash(nowText)).digest('hex'), `${f} is unchanged (no KMS change: the role is already on the PII key's read list)`).toBe(createHash('sha256').update(squash(git(f))).digest('hex'));
    }
    const count = (text: string, type: string) => (text.match(new RegExp(`resource\\s+"${type}"\\s+"`, 'g')) ?? []).length;
    for (const type of ['aws_iam_role', 'aws_iam_role_policy', 'aws_apigatewayv2_route', 'aws_dynamodb_table_item', 'aws_lambda_function', 'aws_lambda_permission']) {
      expect.soft(count(tfNow, type), `no new ${type} in talent-flow-infra`).toBe(count(was, type));
    }
  });
});
