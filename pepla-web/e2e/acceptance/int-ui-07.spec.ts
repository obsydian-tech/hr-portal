import { TALENTFLOW_ENTRY, listOf, listProblems } from './support/nh-444/guardrail'; // child lock int-ui-07.5 (NH-444)
import { ASKREC02_KEY, ASKREC02_SETTINGS, askRec02PolicyIsExact } from './support/ask-rec-02-grants/grants'; // child lock ask-rec-02-grants
import { NH306_KEY, NH306_SETTINGS, nh306PolicyIsExact } from './support/nh-306/grants'; // child lock nh-306.1
import { withoutNh450Smart } from './support/nh-450/older'; // child lock int-ui-07.6 (NH-450)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { ask, baseTables, call, chatTable, modelCalls as chatModelCalls } from './support/chat-02/world';
import {
  A, AI_OFF_LABEL, AI_SKIPPED_LABEL, ANSWER, B, CACHE, CAND, CAND2, CHATS, CHAT_ROUTE, CONFIG, HANDLER, IV, IV2, IV_OTHER, MARK, MODEL_FAST, MODEL_SMART, MODS, NOTE, NOTES_FILE,
  RATE, REPO, ROBOT_EMAIL, ROUTE, STATE, TF_AUDIT, WHAT, WHO, allWrites, auditRows, av, candidate, dynamoCalls, happyVotes, interview, logs, modelCalls, ok, otherCalls,
  plain, runEvent, summarise, systemText, tables, usedUp, userText, vote, voted, type ModelAnswer, type Out, type Who,
} from './support/int-ui-07/harness';
import { ROUTE_FILE, STACKS, attributes, infraFacts, labelsOf, resourcesOf, squash, valueOf, type Facts } from './support/int-ui-07/infra';
import { D11_LINES, DEVELOP_LOCALS, GLOBAL_ID, POLICY_NAME, d11Facts } from './support/int-ui-07/d11';
import { lambdaOfRoute, routesOf } from './support/chat-02/infra';
import { eventOf } from './support/chat-02/world';

/**
 * INT-UI-07 step A · The server half of "Summarise the notes with Batsi" (Jira NH-276, epic NH-223, red).
 * Lock acceptance-lock/int-ui-07: AC-1 to AC-11 of /mnt/project-files/onboarding-cards/specs/INT-UI-07.md (spec check rounds 1 and
 * 2 passed 30 Nov; its rule 3 order is the one after round 2, B-1). Where the spec is silent, cards/int-ui-07.md says what these
 * tests take (D-T-7.1 up).
 *
 * The Lambda tests run the real talentFlowAiChat handler in a fresh Node process each, against CHAT-02's fake AWS with this card's
 * scripted model (support/int-ui-07). The model's answers are the ones the test wrote; a call with no script is refused and
 * recorded. Nothing here calls AWS, Bedrock or any AI service. The Terraform checks read both stacks as text. Everything runs once
 * (desktop-1280, no-backend run): nothing here has a screen width.
 *
 * Q-1 (the instruction text sent with the notes) waits for Iggie: no test reads, pins or checks the system part's words. A build
 * may hold any text there; the tests only check that no note is in it.
 *
 * Planned green before the build (marked in each test): the 404 halves of AC-3 (a route that answers 404 to everything passes them;
 * develop answers 200 with the chat's answer or a refusal, so most fail anyway). Every other test fails on develop.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
test.beforeEach(({}, testInfo) => once(testInfo.project.name));

const NOT_FOUND = { error: 'Not found' };
const ALL_MARKS = [...Object.values(MARK), A, B, CAND, 'CO-MARK'];
/** Never sent: the rows' other values, as words that cannot be in a note (D-T-7.4). */
const NEVER_IN_INPUT = [...ALL_MARKS, IV, 'STRONG_YES', '"YES"', 'on_behalf', 'guest_email', 'guest_name', 'entered_by', 'voterId', 'rating', 'Technical', 'TECHNICAL', 'L2'];
const SIX_DIGITS = /(?<!\p{Nd})\+?\p{Nd}(?:[^\p{L}\p{Nd}]{0,3}\p{Nd}){5,}(?!\p{Nd})/u;
// The three name patterns of AC-11, built from parts so this file does not hold them. The request's version field (named
// VERSION_FIELD below; every Bedrock request to these models must carry it, as the chat's does) is not a model name and is taken out
// first (D-T-7.5).
const VERSION_FIELD = new RegExp(['anth', 'ropic_version'].join(''), 'g');
const MODEL_ID_WORDS = new RegExp([['anth', 'ropic'].join(''), ['clau', 'de-'].join(''), ['us\\.', 'anth', 'ropic'].join('')].join('|'));

function noModel(o: Out, why: string): void {
  expect.soft(modelCalls(o.run), `${why}: the model is not called (${WHAT(o)})`).toEqual([]);
}
/** Only reads on the state table; nothing on the config table; no write but the rate limit and one audit row. */
function readsOnly(o: Out, why: string, allowAudit = false): void {
  expect.soft(dynamoCalls(o.run, STATE).filter((c) => !['Query', 'GetItem', 'BatchGetItem'].includes(c.op)).map((c) => c.op), `${why}: only reads on the state table`).toEqual([]);
  expect.soft(dynamoCalls(o.run, CONFIG).map((c) => c.op), `${why}: no settings read or write (D10)`).toEqual([]);
  const writes = allWrites(o.run).filter((c) => !(c.table === RATE && c.op === 'UpdateItem') && !(allowAudit && c.table === TF_AUDIT && c.op === 'PutItem'));
  expect.soft(writes.map((c) => `${c.op} ${c.table ?? ''}`), `${why}: nothing is written${allowAudit ? ' but the rate limit and the audit row' : ' but the rate limit'}`).toEqual([]);
}
function noMarks(o: Out, why: string, also: string[] = []): void {
  // The summary itself is the one place the answer may be (a DONE answer); everywhere else, nothing.
  const body = o.status === 200 && o.json?.status === 'DONE' ? JSON.stringify({ ...o.json, summary: '' }) : o.text;
  const hay = [logs(o.run), body, JSON.stringify(o.run.error ?? null), JSON.stringify(auditRows(o.run.tables))].join('\n');
  for (const m of [...Object.values(NOTE), 'NOTE-MARK', 'ANSWER-MARK', MARK.candFirst, MARK.candLast, MARK.candEmail, MARK.member, MARK.memberEmail, MARK.guest, MARK.guestEmail, MARK.hr, ...also]) {
    expect.soft(hay.includes(m), `${why}: "${m.slice(0, 40)}" is in no log line, error, audit row or answer body`).toBe(false);
  }
}
const statusOf = (o: Out) => [o.status, o.json?.status ?? o.json?.code ?? o.json?.error];

// ================================================================ AC-1
test.describe('AC-1 Route and wiring', () => {
  test('AC-1 One new route POST /agent/v1/talentflow/interviews/{id}/notes-summary on the agent API with the JWT authorizer, on the existing talentFlowAiChat integration; one Lambda permission for that method and path only; openapi lists it; the role, its policies, the Lambda, the KMS lists and the AI brake are as on develop 9e1e243, except (int-ui-07.1, D11) one new policy nh276-bedrock-global-haiku-ai-chat with only the three global Haiku InvokeModel lines and BEDROCK_MODEL_FAST set to the global Haiku id; no new role, policy, table, key, Lambda or schedule names the route', () => {
    const base = JSON.parse(readFileSync(join(__dirname, 'support', 'int-ui-07', 'baseline-9e1e243', 'infra.json'), 'utf8')) as Facts;
    const now = infraFacts();
    // The route.
    const routes = routesOf(ROUTE);
    expect(routes.map((r) => r.stack), 'exactly one route with that key, in talent-flow-infra').toEqual(['talent-flow-infra']);
    const r = routes[0]!;
    const a = attributes(r.block.body);
    expect.soft(a.get('authorization_type'), 'authorization_type = "JWT"').toBe('"JWT"');
    expect.soft(a.get('authorizer_id'), 'authorizer_id = var.naleko_agent_jwt_authorizer_id').toBe('var.naleko_agent_jwt_authorizer_id');
    expect.soft(a.get('api_id'), 'on the agent API (var.naleko_agent_api_id)').toBe('var.naleko_agent_api_id');
    expect.soft(a.get('target'), 'targets the existing talentflow_ai_chat integration').toBe('"integrations/${aws_apigatewayv2_integration.talentflow_ai_chat.id}"');
    expect.soft(lambdaOfRoute(r.stack, r.block), 'the integration invokes talentFlowAiChat').toBe(valueOf('talent-flow-infra', 'local.tf_lambda_ai_chat'));
    // The permission.
    const perms = STACKS.flatMap((s) => resourcesOf(s, 'aws_lambda_permission').map((b) => ({ s, b, src: attributes(b.body).get('source_arn') ?? '' })));
    const mine = perms.filter((p) => /notes-summary/.test(p.src));
    expect(mine.length, 'exactly one aws_lambda_permission names the route').toBe(1);
    expect.soft(mine[0]!.src, 'its source_arn ends with /*/POST/agent/v1/talentflow/interviews/*/notes-summary').toMatch(/\/\*\/POST\/agent\/v1\/talentflow\/interviews\/\*\/notes-summary"$/);
    expect.soft(mine[0]!.src, 'on the agent API').toContain('${var.naleko_agent_api_id}');
    expect.soft(attributes(mine[0]!.b.body).get('function_name'), 'for talentFlowAiChat').toBe('aws_lambda_function.ai_chat.function_name');
    expect.soft(attributes(mine[0]!.b.body).get('principal'), 'API Gateway may invoke it').toBe('"apigateway.amazonaws.com"');
    // The route file: today's three resources as they were, plus the route and the permission.
    const added = Object.keys(now.routeFile).filter((k) => !(k in base.routeFile));
    expect.soft(added.map((k) => k.split('.')[0]).sort(), 'the route file gains one route and one permission').toEqual(['aws_apigatewayv2_route', 'aws_lambda_permission']);
    for (const [k, v] of Object.entries(base.routeFile)) expect.soft(now.routeFile[k], `${k} is unchanged`).toBe(v);
    // openapi.
    const openapi = readFileSync(join(REPO, 'api', 'openapi.yaml'), 'utf8');
    expect.soft(openapi, 'api/openapi.yaml lists the path with a post').toMatch(/\n {2}\/agent\/v1\/talentflow\/interviews\/\{id\}\/notes-summary:\s*\n(?: {4}[^\n]*\n|\s*\n)*? {4}post:/);
    // The role and everything around it (D-T-7.1: Iggie had not approved D11 on 30 Nov; D-T-7.8: he did on 1 Dec, and child lock
    // int-ui-07.1 lets exactly the D11 policy and the one model setting differ from develop, nothing else).
    // ASK-REC-02 (child lock ask-rec-02-grants): the step A policy on the same role and its two Lambda settings are judged in
    // ask-rec-02.spec.ts AC-15; left out here only while the policy holds exactly its pinned lines (support/ask-rec-02-grants/grants.ts).
    const askRec02 = askRec02PolicyIsExact();
    const nowAskRec02 = askRec02
      ? { ...now, policies: Object.fromEntries(Object.entries(now.policies).filter(([k]) => k !== ASKREC02_KEY)), lambda: ASKREC02_SETTINGS.reduce((l, x) => l.replace(x, ''), now.lambda) }
      : now;
    // NH-306 (child lock nh-306.1): the onboarding key policy on the same role and the six onboarding settings are judged in nh-306.spec.ts
    // AC-10; left out here only while the policy holds exactly its one pinned line (support/nh-306/grants.ts).
    const nowD11 = nh306PolicyIsExact()
      ? { ...nowAskRec02, policies: Object.fromEntries(Object.entries(nowAskRec02.policies).filter(([k]) => k !== NH306_KEY)), lambda: NH306_SETTINGS.reduce((l, x) => l.replace(x, ''), nowAskRec02.lambda) }
      : nowAskRec02;
    const d11 = d11Facts(nowD11, base);
    expect.soft(d11.others, 'every policy of the talentFlowAiChat role that develop 9e1e243 has is as on develop, line by line, and none is gone').toEqual(base.policies);
    expect.soft(d11.added.length, `exactly one new policy on the role (D11), found ${JSON.stringify(d11.added)}`).toBe(1);
    expect.soft(d11.name, `the new policy is named ${POLICY_NAME}`).toBe(POLICY_NAME);
    expect.soft(d11.lines, 'the new policy holds only the three global Haiku InvokeModel lines of D11 (profile; in-region model through the profile; global model through the profile): no other action, resource, wildcard or condition').toEqual(D11_LINES);
    expect.soft(d11.keys, 'the new policy resource has name, role and policy only').toEqual(['name', 'policy', 'role']);
    expect.soft(d11.meta, 'the new policy resource has no count, for_each, provider, lifecycle, depends_on or dynamic block').toEqual([]);
    expect.soft(d11.locals, 'tf_model_fast and tf_model_smart keep their develop values (the older Bedrock statement names them)').toEqual(DEVELOP_LOCALS);
    expect.soft(d11.fast, `the Lambda's BEDROCK_MODEL_FAST is the global Haiku id ${GLOBAL_ID}`).toBe(GLOBAL_ID);
    expect.soft(now.attachments, 'no policy attachment names the role').toEqual(base.attachments);
    expect.soft(now.role, 'the role block is unchanged').toBe(base.role);
    // NH-450 (child lock int-ui-07.6): BEDROCK_MODEL_SMART may be local.tf_model_fast_global (the global Haiku id) and nothing else; nh-450.spec.ts judges it.
    expect.soft(withoutNh450Smart(d11.lambdaElse).replace('tracing_config{mode=local.lambda_tracing_mode}', 'tracing_config{mode="Active"}'), 'apart from BEDROCK_MODEL_FAST (and NH-450\'s BEDROCK_MODEL_SMART), the talentFlowAiChat Lambda block is unchanged (no new setting, role or timeout)').toBe(base.lambda);
    const aiChat = (list: string) => list.replace(/^\[|\]$/g, '').split(',').filter((x) => /ai_chat|AiChat|talentflow_ai/i.test(x));
    for (const k of ['dynamodb_read_role_arns', 'allowed_role_arns'] as const) expect.soft(aiChat(now.kms[k]), `KMS ${k}: the entries naming an AI chat role are unchanged`).toEqual(aiChat(base.kms[k]));
    // NH-444 (child lock int-ui-07.5): the data source that finds the function stays as on develop; the role list is no longer the saved text (it
    // holds addresses with their path), so it is judged apart: the TalentFlow function's role is still one of its entries (D-444.5).
    const brakeData = (s: string) => s.split(/(?=data"|resource"|locals\{|module")/).filter((x) => /^data"/.test(x) && /talentflow_ai_chat/.test(x));
    expect.soft(brakeData(now.guardrail), 'the $20 brake (infra/ai_guardrail.tf) still finds the talentFlowAiChat function as on develop').toEqual(brakeData(base.guardrail));
    expect.soft(listProblems(), 'the $20 brake\'s role list still holds the six roles, talentFlowAiChat\'s among them').toEqual([]);
    expect.soft(listOf(readFileSync(join(REPO, 'infra', 'ai_guardrail.tf'), 'utf8')).entries, 'talentFlowAiChat\'s role is in the $20 brake\'s list').toContain(TALENTFLOW_ENTRY);
    // Nothing new names the route.
    const NAMES_IT = /notes[-_]?summary|notesSummary/i;
    for (const type of ['aws_iam_role', 'aws_iam_role_policy', 'aws_iam_policy', 'aws_lambda_function', 'aws_dynamodb_table', 'aws_kms_key', 'aws_kms_alias', 'aws_cloudwatch_event_rule', 'aws_cloudwatch_event_target', 'aws_scheduler_schedule', 'aws_sqs_queue', 'aws_apigatewayv2_integration']) {
      const named = STACKS.flatMap((s) => resourcesOf(s, type).filter((b) => NAMES_IT.test(b.labels[1] ?? '') || NAMES_IT.test(b.body)).map((b) => `${s}/${type}.${b.labels[1]}`));
      expect.soft(named, `no ${type} names the notes summary`).toEqual([]);
    }
    expect.soft(labelsOf('aws_lambda_function').filter((l) => NAMES_IT.test(l.name)), 'no Lambda is named for it').toEqual([]);
  });
});

// ================================================================ AC-2
test.describe('AC-2 Happy path', () => {
  test('AC-2 A company A Recruiter on a COMPLETED interview with three votes (a member, a guest, one captured by HR), two with comments and one empty: 200 { status: "DONE", summary } with the fake model\'s text; exactly one model call, model BEDROCK_MODEL_FAST, max_tokens 400, no tools, one user part holding "Note 1" and "Note 2" in createdAt order and nothing else from the rows', () => {
    const o = summarise('recA', IV, { model: ok() });
    expect(statusOf(o), `200 DONE (${WHAT(o)})`).toEqual([200, 'DONE']);
    expect.soft(o.json?.summary, 'the summary is the model\'s text').toBe(ANSWER);
    expect.soft(Object.keys(o.json ?? {}).sort(), 'the answer holds status and summary only').toEqual(['status', 'summary']);
    const m = modelCalls(o.run);
    expect(m.length, 'exactly one model call').toBe(1);
    expect.soft(m[0].op, 'InvokeModel').toBe('InvokeModel');
    expect.soft(m[0].modelId, 'the model is the setting BEDROCK_MODEL_FAST').toBe(MODEL_FAST);
    expect.soft(m[0].modelId, 'not the smart model').not.toBe(MODEL_SMART);
    const body = m[0].body;
    expect.soft(body.max_tokens, 'max_tokens 400 (Q-2)').toBe(400);
    expect.soft('tools' in body, 'no tools').toBe(false);
    expect.soft('tool_choice' in body, 'no tool_choice').toBe(false);
    const msgs = Array.isArray(body.messages) ? body.messages : [];
    expect.soft(msgs.map((x: any) => x.role), 'one user part, no history').toEqual(['user']);
    const u = userText(body);
    const i1 = u.indexOf('Note 1'), c1 = u.indexOf(NOTE.member), i2 = u.indexOf('Note 2'), c2 = u.indexOf(NOTE.guest);
    expect.soft([i1 >= 0, c1 >= 0, i2 >= 0, c2 >= 0], 'the user part holds "Note 1", the member\'s comment, "Note 2", the guest\'s comment').toEqual([true, true, true, true]);
    expect.soft(i1 < c1 && c1 < i2 && i2 < c2, 'in createdAt order: the member (08:50) is Note 1, the guest (09:20) Note 2, though the guest sorts first by key').toBe(true);
    expect.soft(/Note 3/.test(u), 'the empty comment makes no note').toBe(false);
    for (const never of NEVER_IN_INPUT) expect.soft(u.includes(never), `the user part holds nothing else from the rows: no "${never}"`).toBe(false);
    // Found by planted fault d2 (the rating put beside each note): with the two notes and their "Note n" labels taken out, no word is left.
    expect.soft(u.split(NOTE.member).join('').split(NOTE.guest).join('').replace(/Note \d+/g, ''), 'the user part is the numbered notes and nothing else (no rating, score, name or id)').toMatch(/^[\s:.\-]*$/);
    expect.soft(u, 'no rating code').not.toMatch(/\b(STRONG_YES|STRONG_NO|YES|NO)\b/);
    const sys = systemText(body);
    for (const n of Object.values(NOTE)) expect.soft(sys.includes(n), 'no note in the system part (the notes are data in the user part)').toBe(false);
    for (const never of ALL_MARKS) expect.soft(sys.includes(never), `the system part holds no "${never}"`).toBe(false);
    expect.soft(JSON.stringify(body).includes(MARK.voterMember) || JSON.stringify(body).includes(MARK.guestId), 'no voter id anywhere in the request').toBe(false);
  });

  test('AC-2 Order and notes kept: dated notes first, earliest first; notes without createdAt after them, by key; whitespace-only and non-string comments make no note; a legacy vote\'s comment is a note; votes are read past the first page', () => {
    const state = [
      candidate(), interview(),
      vote({ voter: 'v-c', comment: 'NOTE-MARK-UNDATED-c', rating: 'YES' }),
      vote({ voter: 'v-a', comment: 'NOTE-MARK-UNDATED-a', legacy: true }),
      vote({ voter: 'v-z', comment: 'NOTE-MARK-LATE', createdAt: '2026-11-20T11:00:00.000Z' }),
      vote({ voter: 'v-y', comment: 'NOTE-MARK-EARLY', createdAt: '2026-11-20T08:00:00.000Z' }),
      vote({ voter: 'v-w', comment: '   \n\t ', createdAt: '2026-11-20T07:00:00.000Z' }),
      av({ ...plainVote('v-n', 12345), }),
      vote({ voter: 'v-m', createdAt: '2026-11-20T09:00:00.000Z' }),
      voted('v-c'), voted('v-a'), voted('v-z'), voted('v-y'), voted('v-w'),
    ];
    const o = summarise('recA', IV, { tables: tables({ state }), model: ok() });
    expect(statusOf(o), `200 DONE (${WHAT(o)})`).toEqual([200, 'DONE']);
    const u = userText(modelCalls(o.run)[0]?.body);
    const order = ['NOTE-MARK-EARLY', 'NOTE-MARK-LATE', 'NOTE-MARK-UNDATED-a', 'NOTE-MARK-UNDATED-c'];
    const at = order.map((x) => u.indexOf(x));
    expect.soft(at.every((x) => x >= 0), `all four notes are sent (${at.join(', ')})`).toBe(true);
    expect.soft([...at].sort((x, y) => x - y), 'early, late, then the undated ones by key (v-a before v-c)').toEqual(at);
    for (const [k, n] of order.entries()) expect.soft(u.indexOf(`Note ${k + 1}`) >= 0 && u.indexOf(`Note ${k + 1}`) < at[k]!, `"Note ${k + 1}" comes before ${n}`).toBe(true);
    expect.soft(/Note 5/.test(u), 'only four notes: whitespace, a number and a missing comment make none').toBe(false);
    expect.soft(u.includes('12345'), 'a non-string comment is not sent').toBe(false);
  });
});

/** A vote row whose comment is a number (not a string). */
function plainVote(voter: string, n: number): Record<string, any> {
  const r = vote({ voter, createdAt: '2026-11-20T08:30:00.000Z' });
  return { ...plain(r), comment: n };
}

// ================================================================ AC-3
test.describe('AC-3 Only that interview, only that company', () => {
  test('AC-3 Votes of another interview of the same candidate and a vote stamped with company B under A\'s candidate are not sent; the company is never taken from the body, query or headers', () => {
    const state = [
      candidate(), interview(), interview(IV_OTHER, CAND, A, 'COMPLETED'), ...happyVotes(),
      vote({ voter: 'sub-a-other', comment: NOTE.otherIv, iv: IV_OTHER, createdAt: '2026-11-20T08:00:00.000Z' }),
      vote({ voter: 'sub-b-plant', comment: NOTE.bStamped, c: B, createdAt: '2026-11-20T08:10:00.000Z' }),
    ];
    const forged = { body: { tenant_id: B, tenantId: B, candidateId: CAND2 }, query: { tenant_id: B, tenantId: B }, headers: { 'x-tenant-id': B, 'x-company-id': B } };
    for (const [why, a] of [['plain', {}], ['with B named in the body, query and headers', forged]] as const) {
      const o = summarise('recA', IV, { tables: tables({ state }), model: ok() }, a);
      expect(statusOf(o), `${why}: 200 DONE (${WHAT(o)})`).toEqual([200, 'DONE']);
      const u = userText(modelCalls(o.run)[0]?.body);
      expect.soft(u.includes(NOTE.member) && u.includes(NOTE.guest), `${why}: this interview's two notes are sent`).toBe(true);
      expect.soft(u.includes(NOTE.otherIv), `${why}: another interview's note is not sent`).toBe(false);
      expect.soft(u.includes(NOTE.bStamped), `${why}: a vote stamped with company B is not sent`).toBe(false);
      expect.soft(/Note 3/.test(u), `${why}: two notes only`).toBe(false);
    }
  });

  test('AC-3 Company B\'s Recruiter asking for A\'s interview gets 404 (never 403), also naming A in the body, query and headers; an interview or candidate row stamped with B under A\'s key gives A\'s Recruiter 404; the model is never called [the 404 halves may pass on a route that answers 404 to everything]', () => {
    const forgedA = { body: { tenant_id: A, tenantId: A }, query: { tenant_id: A }, headers: { 'x-tenant-id': A } };
    for (const [why, a] of [['plain', {}], ['naming A in the body, query and headers', forgedA]] as const) {
      const o = summarise('recB', IV, { model: ok() }, a);
      expect.soft([o.status, o.json], `B on A's interview, ${why}: 404 { error: "Not found" } (${WHAT(o)})`).toEqual([404, NOT_FOUND]);
      noModel(o, `B, ${why}`);
      readsOnly(o, `B, ${why}`);
      noMarks(o, `B, ${why}`);
    }
    // A's own key, a row of B.
    const ivB = [candidate(CAND2, A), interview(IV2, CAND2, B), vote({ voter: 'sub-x', comment: 'NOTE-MARK-B-IV', iv: IV2, cand: CAND2, c: B, createdAt: '2026-11-20T08:00:00.000Z' })];
    const o1 = summarise('recA', IV2, { tables: tables({ state: [candidate(), interview(), ...happyVotes(), ...ivB] }), model: ok() });
    expect.soft([o1.status, o1.json], `an interview row stamped with B under A's candidate: 404 (${WHAT(o1)})`).toEqual([404, NOT_FOUND]);
    noModel(o1, 'interview of B');
    const candB = [candidate(CAND2, B), interview(IV2, CAND2, A), vote({ voter: 'sub-x', comment: 'NOTE-MARK-B-CAND', iv: IV2, cand: CAND2, createdAt: '2026-11-20T08:00:00.000Z' })];
    const o2 = summarise('recA', IV2, { tables: tables({ state: [candidate(), interview(), ...happyVotes(), ...candB] }), model: ok() });
    expect.soft([o2.status, o2.json], `an interview of A under a candidate row stamped with B: 404 (${WHAT(o2)})`).toEqual([404, NOT_FOUND]);
    noModel(o2, 'candidate of B');
    const o3 = summarise('recA', IV2, { tables: tables({ state: [candidate(), interview(), ...happyVotes(), interview(IV2, CAND2, A)] }), model: ok() });
    expect.soft([o3.status, o3.json], `an interview whose candidate row does not exist: 404 (${WHAT(o3)})`).toEqual([404, NOT_FOUND]);
    noModel(o3, 'no candidate');
    const o4 = summarise('recA', 'aaaaaaaa-0000-4000-8000-000000000000', { model: ok() });
    expect.soft([o4.status, o4.json], `no such interview: 404 (${WHAT(o4)})`).toEqual([404, NOT_FOUND]);
    noModel(o4, 'no interview');
    for (const bad of ['../SAGA', 'x'.repeat(300), 'a b', 'iv#1', '']) {
      const o = summarise('recA', bad, { model: ok() });
      expect.soft([o.status, o.json], `a bad id "${bad.slice(0, 12)}": 404 (${WHAT(o)})`).toEqual([404, NOT_FOUND]);
      noModel(o, `bad id ${bad.slice(0, 12)}`);
      expect.soft(dynamoCalls(o.run, STATE), `bad id "${bad.slice(0, 12)}": no state table read`).toEqual([]);
    }
  });
});

// ================================================================ AC-4
test.describe('AC-4 Who', () => {
  test('AC-4 A Recruiter of A passes; 403 for a caller outside hr_staff, an hr_staff login without perm-recruitment, a hiring manager who decides (HR_OR_HM), one who does not, and a panel member who is not a Recruiter; each 403 before any table read (tenants included) and without a model call', () => {
    for (const who of ['recA', 'oldHrA'] as Who[]) {
      const o = summarise(who, IV, { model: ok() });
      expect.soft(statusOf(o), `${who}: a Recruiter gets 200 DONE (${WHAT(o)})`).toEqual([200, 'DONE']);
    }
    for (const who of ['employeeA', 'adminA', 'hrNoTickA', 'hmDecidesA', 'hmOtherA', 'panelA'] as Who[]) {
      const o = summarise(who, IV, { model: ok() });
      expect.soft(o.status, `${who}: 403 (${WHAT(o)})`).toBe(403);
      expect.soft(dynamoCalls(o.run).map((c) => `${c.op} ${c.table}`), `${who}: no table read at all, the tenants table included`).toEqual([]);
      noModel(o, who);
      noMarks(o, who);
    }
  });
});

// ================================================================ AC-5
test.describe('AC-5 Refusals before the model', () => {
  test('AC-5 No custom:staff_id 401 with no read; Recruitment off 403; not COMPLETED 409 NOT_DONE; no non-empty comment 409 NO_NOTES; Ask Batsi off 403; rate limit used up 429 with Retry-After; never a model call, a write to the state table or a settings read', () => {
    const cases: Array<[string, () => Out, number, string | undefined]> = [
      ['no staff id', () => summarise('noStaffA', IV, { model: ok() }), 401, undefined],
      ['Recruitment off', () => summarise('recA', IV, { tables: tables({ a: MODS.noRecruitment }), model: ok() }), 403, undefined],
      ...(['SCHEDULED', 'CANCELLED', 'DID_NOT_HAPPEN'].map((s) => [`interview ${s}`, () => summarise('recA', IV, { tables: tables({ state: [candidate(), interview(IV, CAND, A, s), ...happyVotes()] }), model: ok() }), 409, 'NOT_DONE'] as [string, () => Out, number, string])),
      ['no comment at all', () => summarise('recA', IV, { tables: tables({ state: [candidate(), interview(), vote({ voter: 'v1', createdAt: '2026-11-20T08:00:00.000Z' }), vote({ voter: 'v2', comment: '', createdAt: '2026-11-20T08:01:00.000Z' }), vote({ voter: 'v3', comment: '  \n ', createdAt: '2026-11-20T08:02:00.000Z' }), vote({ voter: 'v4', comment: null })] }), model: ok() }), 409, 'NO_NOTES'],
      ['notes only on another interview', () => summarise('recA', IV, { tables: tables({ state: [candidate(), interview(), interview(IV_OTHER), vote({ voter: 'v1', comment: NOTE.otherIv, iv: IV_OTHER })] }), model: ok() }), 409, 'NO_NOTES'],
      ['no votes', () => summarise('recA', IV, { tables: tables({ state: [candidate(), interview()] }), model: ok() }), 409, 'NO_NOTES'],
      ['Ask Batsi off', () => summarise('recA', IV, { tables: tables({ a: MODS.noBatsi }), model: ok() }), 403, undefined],
      ['Ask Batsi never set (no modules attribute, founding)', () => summarise('recA', IV, { tables: tables({ a: undefined }), model: ok() }), 403, undefined],
      ['rate limit used up', () => summarise('recA', IV, { tables: tables({ extra: { [RATE]: usedUp(WHO.recA.staff!) } }), model: ok() }), 429, undefined],
    ];
    for (const [why, run, status, code] of cases) {
      const o = run();
      expect.soft(o.status, `${why}: ${status} (${WHAT(o)})`).toBe(status);
      if (code) expect.soft(o.json?.code, `${why}: code ${code}`).toBe(code);
      if (status === 401) {
        expect.soft(o.json, 'no staff id: the chat\'s body').toEqual({ error: 'Missing staff_id claim in JWT' });
        expect.soft(dynamoCalls(o.run), 'no staff id: no read at all').toEqual([]);
      }
      if (status === 429) expect.soft(Number(o.headers['retry-after']), 'rate limit: a Retry-After header in seconds').toBeGreaterThan(0);
      noModel(o, why);
      readsOnly(o, why);
      noMarks(o, why);
    }
  });
});

// ================================================================ AC-6
test.describe('AC-6 Robots and the off switch', () => {
  test('AC-6 A robot (group e2e-robots; separately a blackhole.postmarkapp.com email) with every condition met gets 200 { status: "AI_SKIPPED", summary: AI_SKIPPED_LABEL } and no model call; AI_CALLS_ENABLED=false gives 200 AI_OFF with AI_OFF_LABEL and no call; a robot of a company with Ask Batsi off gets 403 (D5)', () => {
    const robots: Array<[string, () => Out]> = [
      ['the robot group', () => summarise('robotA', IV, { model: ok() })],
      ['the robot email', () => runEvent(eventOf(WHO.recA, ROUTE, { path: { id: IV }, claims: { email: ROBOT_EMAIL } }), { model: ok() })],
      ['the robot email as the username', () => runEvent(eventOf(WHO.recA, ROUTE, { path: { id: IV }, claims: { 'cognito:username': ROBOT_EMAIL } }), { model: ok() })],
    ];
    for (const [why, run] of robots) {
      const o = run();
      expect.soft([o.status, o.json], `${why}: 200 AI_SKIPPED with the guard's label (${WHAT(o)})`).toEqual([200, { status: 'AI_SKIPPED', summary: AI_SKIPPED_LABEL }]);
      noModel(o, why);
      readsOnly(o, why, true);
    }
    const off = summarise('recA', IV, { model: ok(), env: { AI_CALLS_ENABLED: 'false' } });
    expect.soft([off.status, off.json], `AI_CALLS_ENABLED=false: 200 AI_OFF (${WHAT(off)})`).toEqual([200, { status: 'AI_OFF', summary: AI_OFF_LABEL }]);
    noModel(off, 'AI off');
    const robotOff = summarise('robotA', IV, { tables: tables({ a: MODS.noBatsi }), model: ok() });
    expect.soft(robotOff.status, `a robot of a company with Ask Batsi off: 403, the switch comes before the robot answer (D5) (${WHAT(robotOff)})`).toBe(403);
    noModel(robotOff, 'robot, Ask Batsi off');
    // A robot on a not-Done interview is told so: the checks before the robot answer still run.
    const robotNotDone = summarise('robotA', IV, { tables: tables({ state: [candidate(), interview(IV, CAND, A, 'SCHEDULED'), ...happyVotes()] }), model: ok() });
    expect.soft([robotNotDone.status, robotNotDone.json?.code], `a robot on a SCHEDULED interview: 409 NOT_DONE (${WHAT(robotNotDone)})`).toEqual([409, 'NOT_DONE']);
  });
});

// ================================================================ AC-7
test.describe('AC-7 Numbers removed both ways', () => {
  test('AC-7 A comment holding an ID number, a phone number and a bank number reaches the model with each removed; an answer holding them comes back with each removed', () => {
    const NUMS = ['8001015009087', '082 555 0147', '62-1234-5678-9'];
    const comment = `NOTE-MARK-NUMS ID ${NUMS[0]} phone ${NUMS[1]} bank ${NUMS[2]} end of note`;
    const state = [candidate(), interview(), vote({ voter: 'v1', comment, createdAt: '2026-11-20T08:00:00.000Z' })];
    const o = summarise('recA', IV, { tables: tables({ state }), model: ok(`ANSWER-MARK they gave ID ${NUMS[0]}, phone ${NUMS[1]} and account ${NUMS[2]} in the notes.`) });
    expect(statusOf(o), `200 DONE (${WHAT(o)})`).toEqual([200, 'DONE']);
    const u = userText(modelCalls(o.run)[0]?.body);
    expect.soft(u.includes('NOTE-MARK-NUMS ID') && u.includes('end of note'), 'the note is sent').toBe(true);
    for (const n of NUMS) expect.soft(u.includes(n), `the model never gets "${n}"`).toBe(false);
    expect.soft(SIX_DIGITS.test(u), 'no run of six or more digits reaches the model').toBe(false);
    const s = String(o.json?.summary ?? '');
    expect.soft(s.includes('ANSWER-MARK they gave ID'), 'the answer comes back').toBe(true);
    for (const n of NUMS) expect.soft(s.includes(n), `the answer never shows "${n}"`).toBe(false);
    expect.soft(SIX_DIGITS.test(s), 'no run of six or more digits in the answer').toBe(false);
  });
});

// ================================================================ AC-8
test.describe('AC-8 Failures', () => {
  test('AC-8 The model throws: 503 AI_FAILED; the brake\'s AccessDenied: 503 AI_FAILED; empty text, whitespace, no text block or a refusal stop reason: 502 NO_SUMMARY; a stop at max tokens is an answer; an answer over 2000 characters is cut to 2000; one throttle is retried once', () => {
    const cases: Array<[string, ModelAnswer[], number, string]> = [
      ['a model error', [{ error: { name: 'ModelErrorException', message: 'ANSWER-MARK upstream failure' } }], 503, 'AI_FAILED'],
      ['a timeout', [{ error: { name: 'TimeoutError', message: 'timed out' } }], 503, 'AI_FAILED'],
      ['the brake\'s deny', [{ error: { name: 'AccessDeniedException', message: 'User is not authorized to perform: bedrock:InvokeModel with an explicit deny' } }], 503, 'AI_FAILED'],
      ['a validation error naming the model', [{ error: { name: 'ValidationException', message: 'The provided model identifier is invalid.' } }], 503, 'AI_FAILED'],
      ['two throttles', [{ error: { name: 'ThrottlingException', message: 'slow down' } }, { error: { name: 'ThrottlingException', message: 'slow down' } }], 503, 'AI_FAILED'],
      ['empty text', [{ text: '' }], 502, 'NO_SUMMARY'],
      ['whitespace only', [{ text: '  \n\t ' }], 502, 'NO_SUMMARY'],
      ['no text block', [{ content: [] }], 502, 'NO_SUMMARY'],
      ['a refusal', [{ text: 'ANSWER-MARK I cannot help with that.', stop_reason: 'refusal' }], 502, 'NO_SUMMARY'],
      ['a tool use stop', [{ content: [{ type: 'tool_use', id: 't1', name: 'x', input: {} }], stop_reason: 'tool_use' }], 502, 'NO_SUMMARY'],
    ];
    for (const [why, model, status, code] of cases) {
      const o = summarise('recA', IV, { model });
      expect.soft([o.status, o.json?.code], `${why}: ${status} ${code} (${WHAT(o)})`).toEqual([status, code]);
      expect.soft(JSON.stringify(o.json ?? null), `${why}: no error text in the answer`).not.toMatch(/Exception|stack|arn:|bedrock|ANSWER-MARK|upstream|not authorized/i);
      readsOnly(o, why, true);
      noMarks(o, why);
    }
    const twoThrottles = summarise('recA', IV, { model: [{ error: { name: 'ThrottlingException' } }, { error: { name: 'ThrottlingException' } }, ...ok()] });
    expect.soft(modelCalls(twoThrottles.run).length, 'a throttle is retried once, not twice').toBe(2);
    const throttled = summarise('recA', IV, { model: [{ error: { name: 'ThrottlingException', message: 'slow down' } }, ...ok()] });
    expect.soft(statusOf(throttled), `one throttle then an answer: 200 DONE (${WHAT(throttled)})`).toEqual([200, 'DONE']);
    expect.soft(modelCalls(throttled.run).length, 'two sends: the first and one retry').toBe(2);
    const maxTokens = summarise('recA', IV, { model: [{ text: 'ANSWER-MARK cut short at the', stop_reason: 'max_tokens' }] });
    expect.soft([maxTokens.status, maxTokens.json], `a stop at max tokens: 200 DONE with the text (${WHAT(maxTokens)})`).toEqual([200, { status: 'DONE', summary: 'ANSWER-MARK cut short at the' }]);
    const long = 'ANSWER-MARK ' + 'Words about the panel. '.repeat(120);
    const cut = summarise('recA', IV, { model: ok(`\n  ${long}  \n`) });
    expect.soft(statusOf(cut), `a long answer: 200 DONE (${WHAT(cut)})`).toEqual([200, 'DONE']);
    expect.soft(String(cut.json?.summary ?? '').length, 'cut to 2000 characters').toBe(2000);
    expect.soft(cut.json?.summary, 'trimmed, then the first 2000 characters').toBe(long.trim().slice(0, 2000));
  });
});

// ================================================================ AC-9
test.describe('AC-9 Nothing stored, nothing logged', () => {
  test('AC-9 After a summary: nothing written to the chats table, the prompt cache or any state row; exactly one audit row with only staff id, company, candidate, interview, route, model, token counts, latency, status and the number of notes; no comment, answer, name or email in any log line, audit row or error, in every case of AC-2 to AC-8', () => {
    const before = tables();
    const o = summarise('recA', IV, { tables: before, model: ok() });
    expect(statusOf(o), `200 DONE (${WHAT(o)})`).toEqual([200, 'DONE']);
    expect.soft(dynamoCalls(o.run, CHATS), 'the chats table is not touched').toEqual([]);
    expect.soft(dynamoCalls(o.run, CACHE), 'the prompt cache is not touched').toEqual([]);
    expect.soft(o.run.tables[STATE], 'every state row is as it was').toEqual(before[STATE]);
    readsOnly(o, 'a summary', true);
    expect.soft(otherCalls(o.run).map((c) => `${c.service} ${c.op}`), 'no other outside call (no HTTP, Lambda, event, secret)').toEqual([]);
    const audit = auditRows(o.run.tables);
    expect(audit.length, 'exactly one audit row').toBe(1);
    const row = audit[0]!;
    const values = JSON.stringify(row);
    for (const want of [WHO.recA.staff!, A, CAND, IV, MODEL_FAST]) expect.soft(values.includes(want), `the audit row holds ${want}`).toBe(true);
    expect.soft(Object.values(row).some((v) => v === 2 || v === '2'), 'the audit row holds the number of notes (2)').toBe(true);
    for (const k of ['promptSummary', 'responseSummary', 'toolCallsMade', 'employees_accessed', 'screenContext', 'message', 'prompt', 'response', 'notes', 'summary']) expect.soft(k in row, `the audit row has no ${k}`).toBe(false);
    expect.soft(Object.values(row).filter((v) => typeof v === 'string' && v.length > 80), 'no long text in the audit row').toEqual([]);
    noMarks(o, 'a summary', [WHO.recA.sub + '@example.test']);
    expect.soft(logs(o.run), 'no chat request line on this path').not.toContain('ai_chat_request');
    // Across the other outcomes: the same.
    const others: Array<[string, Out]> = [
      ['robot', summarise('robotA', IV, { model: ok() })],
      ['failure', summarise('recA', IV, { model: [{ error: { name: 'ModelErrorException', message: `failed on ${NOTE.member}` } }] })],
      ['refusal', summarise('recA', IV, { model: [{ text: `ANSWER-MARK no ${NOTE.guest}`, stop_reason: 'refusal' }] })],
      ['no notes', summarise('recA', IV, { tables: tables({ state: [candidate(), interview(), vote({ voter: 'v1', comment: ' ' })] }), model: ok() })],
      ['B', summarise('recB', IV, { model: ok() })],
      ['a state read failure', summarise('recA', IV, { model: ok(), fail: { service: 'dynamodb', ops: ['Query'], message: `boom ${NOTE.member}`, name: 'InternalServerError' } })],
    ];
    for (const [why, x] of others) {
      noMarks(x, why, [WHO.recA.sub + '@example.test']);
      expect.soft(dynamoCalls(x.run, CHATS), `${why}: the chats table is not touched`).toEqual([]);
      expect.soft(dynamoCalls(x.run, CACHE), `${why}: the prompt cache is not touched`).toEqual([]);
      expect.soft(x.run.tables[STATE]?.length, `${why}: no state row added`).toBe((x === others[3]![1] ? 3 : before[STATE]!.length));
    }
  });
});

// ================================================================ AC-10
test.describe('AC-10 The chat is untouched', () => {
  test('AC-10 With the new route in place, a Recruitment chat question behaves as before (CHAT-02\'s case, both chat route keys), and a request with the new route key never reaches the chat\'s body parse, the chats table or the prompt cache', () => {
    test.setTimeout(120_000);
    // CHAT-02 AC-21's Recruitment chat case, the switch on: an answer from the scripted model, a stored chat.
    for (const route of ['POST /agent/v1/ai-chat', CHAT_ROUTE]) {
      const q = call('talentFlowAiChat', 'a1', route, { body: { message: 'How many candidates are at the interview stage?', templateId: 'freeform' } }, { tables: baseTables('on'), bedrock: { intent: 'TOOL_REQUIRED', answers: [{ text: 'CHAT-ANSWER-MARK three candidates' }] } });
      expect.soft([q.status, q.json?.message], `${route}: the chat answers as before`).toEqual([200, 'CHAT-ANSWER-MARK three candidates']);
      expect.soft(typeof q.json?.chatId, `${route}: the answer carries its chat id`).toBe('string');
      expect.soft(chatTable(q.run.tables).filter((r) => String(r['sk']).startsWith('CHAT#')).length, `${route}: one stored chat`).toBe(1);
      expect.soft(chatModelCalls(q.run).some((c: any) => c.kind === 'answer'), `${route}: the chat still sends its tools`).toBe(true);
    }
    // The new route with a body the chat could not parse, and chat fields that would make the chat read history.
    for (const body of ['{not json', JSON.stringify({ message: 'hello', chatId: '01CHAT02SEED00000000000001', templateId: 'follow_up', followUpText: 'more' })]) {
      const o = runEvent(eventOf(WHO.recA, ROUTE, { path: { id: IV }, body }), { model: ok() });
      expect.soft(statusOf(o), `new route, body ${body.slice(0, 12)}: 200 DONE, the body is not read (${WHAT(o)})`).toEqual([200, 'DONE']);
      expect.soft(dynamoCalls(o.run, CHATS), 'never the chats table').toEqual([]);
      expect.soft(dynamoCalls(o.run, CACHE), 'never the prompt cache').toEqual([]);
      expect.soft(modelCalls(o.run).length, 'one model call: no intent call, no history summary').toBe(1);
      expect.soft(logs(o.run), 'never the chat\'s request line').not.toContain('ai_chat_request');
      expect.soft(o.json?.message, 'not the chat\'s answer shape').toBeUndefined();
    }
  });
});

// ================================================================ AC-11
test.describe('AC-11 Text checks', () => {
  test('AC-11 notes-summary.mjs imports the guard from ../shared/ai-guard.mjs and takes the model id only from process.env; no model name in it or in these tests; the path notes-summary appears only in the files the spec lists; nothing schedules it', () => {
    expect(existsSync(NOTES_FILE), 'lambda/talentFlowAiChat/notes-summary.mjs exists').toBe(true);
    const src = readFileSync(NOTES_FILE, 'utf8');
    expect.soft(src, 'it exports notesSummary').toMatch(/export\s+(async\s+)?function\s+notesSummary\b|export\s+const\s+notesSummary\b|export\s*\{[^}]*\bnotesSummary\b/);
    expect.soft(src, 'it imports from ../shared/ai-guard.mjs').toMatch(/from\s+['"]\.\.\/shared\/ai-guard\.mjs['"]/);
    expect.soft(src, 'it reads BEDROCK_MODEL_FAST from process.env').toMatch(/process\.env(\.BEDROCK_MODEL_FAST|\[['"]BEDROCK_MODEL_FAST['"]\])/);
    expect.soft(MODEL_ID_WORDS.test(src.replace(VERSION_FIELD, '')), 'no model name in notes-summary.mjs').toBe(false);
    expect.soft(/setInterval|setTimeout\s*\([^)]*,\s*\d{4,}/.test(src), 'no timer in it').toBe(false);
    const index = readFileSync(HANDLER, 'utf8');
    expect.soft(index, 'index.mjs sends the exact route key to notesSummary').toContain('POST /agent/v1/talentflow/interviews/{id}/notes-summary');
    expect.soft(index, 'index.mjs imports ./notes-summary.mjs').toMatch(/from\s+['"]\.\/notes-summary\.mjs['"]|import\(\s*['"]\.\/notes-summary\.mjs['"]\s*\)/);
    const tests = ['int-ui-07.spec.ts', ...(existsSync(join(__dirname, 'int-ui-07-screen.spec.ts')) ? ['int-ui-07-screen.spec.ts'] : [])].map((f) => readFileSync(join(__dirname, f), 'utf8'));
    const support = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'pepla-web/e2e/acceptance/support/int-ui-07', 'pepla-web/e2e/acceptance/support/int-ui/notes-summary.ts'], { cwd: REPO, encoding: 'utf8' }).split('\n').filter((f) => f && !f.endsWith('.json')).map((f) => readFileSync(join(REPO, f), 'utf8'));
    for (const t of [...tests, ...support]) expect.soft(MODEL_ID_WORDS.test(t), 'no model name in the tests or their helpers').toBe(false);
    // Where the path appears.
    const hits = execFileSync('git', ['grep', '-l', '--untracked', '-F', 'notes-summary', '--', '.', ':!pepla-web/node_modules', ':!lambda/**/node_modules'], { cwd: REPO, encoding: 'utf8' }).split('\n').filter(Boolean);
    const allowed = [
      /^lambda\/talentFlowAiChat\/index\.mjs$/, /^lambda\/talentFlowAiChat\/notes-summary\.mjs$/, /^talent-flow-infra\/talent-flow-ai-chat-route\.tf$/, /^api\/openapi\.yaml$/,
      /^pepla-web\/src\/app\/core\/api\/openapi\.d\.ts$/, /^pepla-web\/e2e\/acceptance\/int-ui-07[\w.-]*\.spec\.ts$/, /^pepla-web\/e2e\/acceptance\/support\/int-ui-07\//,
      /^pepla-web\/e2e\/acceptance\/support\/int-ui\/notes-summary\.ts$/, /^pepla-web\/e2e\/acceptance\/cards\/int-ui-07[\w.-]*\.md$/, /^pepla-web\/e2e\/acceptance\/README\.md$/,
      // Lock check round 1: the TEN-04 walk row of the route (builder) and the chat-15.9 comment hold the path too.
      /^scripts\/tenancy\/ten-04-rows\.json$/, /^pepla-web\/e2e\/acceptance\/chat-15\.spec\.ts$/,
      // Child lock int-ui-07.3: REC-10's locked baseline of file hashes lists the Lambda file by name (checked below: only as that name).
      /^pepla-web\/e2e\/acceptance\/support\/rec-10\/baseline-52cd5b5\.json$/,
    ];
    const REC10_BASELINE = 'pepla-web/e2e/acceptance/support/rec-10/baseline-52cd5b5.json';
    if (hits.includes(REC10_BASELINE)) {
      const text = readFileSync(join(REPO, REC10_BASELINE), 'utf8');
      const all = text.split('notes-summary').length - 1;
      const asName = text.split('"lambda/talentFlowAiChat/notes-summary.mjs"').length - 1;
      expect.soft(all, `${REC10_BASELINE} names notes-summary only as the quoted file name "lambda/talentFlowAiChat/notes-summary.mjs"`).toBe(asName);
    }
    const app = hits.filter((f) => f.startsWith('pepla-web/src/app/features/recruitment/'));
    expect.soft(hits.filter((f) => !allowed.some((r) => r.test(f)) && !f.startsWith('pepla-web/src/app/features/recruitment/')), 'notes-summary appears in no other file').toEqual([]);
    expect.soft(app.length, `at most the one screen file and its service under features/recruitment name it (${app.join(', ')})`).toBeLessThanOrEqual(2);
    for (const f of app) expect.soft(/setInterval|timer\(|interval\(/.test(readFileSync(join(REPO, f), 'utf8')), `${f}: no timer`).toBe(false);
    // No schedule or event rule names it (the route file is the only Terraform file allowed above, and it holds a route and a permission).
    const tf = readFileSync(ROUTE_FILE, 'utf8');
    expect.soft(/aws_cloudwatch_event_rule|aws_scheduler_schedule|schedule_expression/.test(tf), 'no schedule in the route file').toBe(false);
    void squash;
  });
});
