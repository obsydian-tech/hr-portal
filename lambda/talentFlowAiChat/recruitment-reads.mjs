/**
 * ASK-REC-02 step A (NH-303): the Recruitment reads Batsi's Recruitment assistant is offered.
 * Each read runs as the asker (ctx from the asker's own sign-in) and returns only the fields rule 3 names. Nothing here writes, except one
 * agent-audit row per candidate_interviews call (D-14).
 */
import { DynamoDBClient, GetItemCommand, PutItemCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { ownsRow } from '../shared/tenant.mjs';
import { callerId, canDecide, hiringManagerOf, isManager } from '../shared/recruitment-access.mjs';
import { decisionDeciderOf } from '../shared/recruitment-actions/candidate-progress.mjs';
import { feedbackDue } from '../shared/feedback-due-list.mjs';
import { listCandidates } from '../shared/recruitment-actions/candidate-list.mjs';
import { listRoles } from '../shared/recruitment-actions/roles-read.mjs';
import { listOffers } from '../shared/recruitment-actions/offers.mjs';
import { candidateRows } from '../shared/interview-scoring.mjs';
import { settingsForRead, DEFAULTS } from '../shared/recruitment-settings.mjs';
import { criteriaOf, interviewNumbers, oneDecimal } from '../shared/scoring.mjs';
import { namesAPerson } from '../shared/flag-people.mjs';
import { flagTitle } from '../shared/flag-titles.mjs';
import { PROPOSE_TOOL_DEFINITIONS } from '../shared/recruitment-ai-tools.mjs';

const ddb = new DynamoDBClient({});
// The Lambda client is loaded when list_flags first runs, so a test fake of @aws-sdk/client-lambda without InvokeCommand still loads this file.
let lambda;
async function invoke(input) {
  const { LambdaClient, InvokeCommand } = await import('@aws-sdk/client-lambda');
  lambda ??= new LambdaClient({});
  return lambda.send(new InvokeCommand(input));
}
const STATE = () => process.env.STATE_TABLE_NAME ?? 'talent-flow-state';
const AUDIT = () => process.env.AGENT_AUDIT_TABLE_NAME ?? 'talent-flow-agent-audit';
const TILES = () => process.env.TILES_FUNCTION_NAME ?? 'getIntelligenceTiles';

/** Code puts the flags block's full titles here; JSON (the model, the audit row) never carries a Symbol key. */
export const SCREEN = Symbol('screen');
/** Step B: the summary text, for the screen only. Not enumerable: JSON (the model, the audit row) never carries it. */
export const SUMMARY = Symbol('summary');

export const READ_TOOL_DEFINITIONS = [
  {
    name: 'list_candidates',
    description: 'List the company\'s candidates in the order the Recruitment board uses, with counts. Each candidate has id, name, stage, role, level, stage time (sla_status, due_at), dates, whether they are the asker\'s own (mine) and whether a Not hired decision is waiting and on whom.',
    input_schema: {
      type: 'object',
      properties: {
        stage: { type: 'string', enum: ['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER', 'NOT_HIRED'] },
        role_id: { type: 'string', description: 'Only the candidates of this role' },
        search: { type: 'string', description: 'Part of a name or role title' },
        limit: { type: 'number', description: 'Candidates to show, at most 50' },
      },
    },
  },
  {
    name: 'list_roles',
    description: 'List the company\'s open or closed roles with their id, title, level, status, candidate counts and opened date.',
    input_schema: { type: 'object', properties: { status: { type: 'string', enum: ['OPEN', 'CLOSED'] } } },
  },
  {
    name: 'candidate_interviews',
    description: 'For one candidate: each interview\'s type, status, date and time, how many people voted and how many still owe a vote, and the panel\'s average score (1 to 5) when two or more people voted.',
    input_schema: { type: 'object', properties: { candidate_id: { type: 'string', description: 'The candidate id from list_candidates' } }, required: ['candidate_id'] },
  },
  {
    name: 'list_offers',
    description: 'List the company\'s offers: id, candidate name, role title, state, expiry date and whether the asker drafted it.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'list_flags',
    description: 'List Batsi\'s flags the asker sees on the Flags screen: rule id, candidate id, name and stage, and the time facts behind the flag.',
    input_schema: { type: 'object', properties: {} },
  },
];

/** Step B: the notes summary of one Done interview. The model gets { shown: true } only; the screen gets the summary. */
export const SUMMARISE_TOOL_DEFINITION = {
  name: 'summarise_interview_notes',
  description: 'Show a short summary of the panel\'s notes for one Done interview on the screen. You do not see the summary or the notes; the answer is { shown: true } or a code.',
  input_schema: { type: 'object', properties: { interview_id: { type: 'string', description: 'The interview id from candidate_interviews' } }, required: ['interview_id'] },
};

export { PROPOSE_TOOL_DEFINITIONS };

const ctxOf = (context) => ({ tenantId: context.tenantId, personId: callerId(context.event), event: context.event });
const bodyOf = (answer) => { try { return JSON.parse(answer?.body ?? 'null'); } catch { return null; } };
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));
const CANDIDATE_FIELDS = ['id', 'name', 'stage', 'role_id', 'role_title', 'level', 'sla_status', 'due_at', 'stage_entered_at', 'applied_at', 'mine'];

export async function list_candidates(args, context) {
  let answer;
  try {
    answer = await listCandidates(ctxOf(context), {
      ...(typeof args?.stage === 'string' ? { stage: args.stage } : {}),
      ...(typeof args?.role_id === 'string' ? { role_id: args.role_id } : {}),
      ...(typeof args?.search === 'string' ? { search: args.search } : {}),
      limit: String(Math.min(Math.max(Number.isFinite(Number(args?.limit)) ? Math.floor(Number(args.limit)) : 25, 1), 50)),
    });
  } catch { return { error_code: 'UNAVAILABLE' }; } // NH-298 (D-298.8): a thrown read never reaches the model
  const body = bodyOf(answer);
  if (answer?.statusCode !== 200 || !body) return { error_code: 'UNAVAILABLE' };
  return {
    candidates: (body.candidates ?? []).map((c) => ({
      ...pick(c, CANDIDATE_FIELDS),
      not_hired_pending: c.not_hired_pending ? { awaiting: { kind: c.not_hired_pending.awaiting?.kind ?? 'HR' } } : null,
    })),
    counts: body.counts,
  };
}

export async function list_roles(args, context) {
  const answer = await listRoles(ctxOf(context), typeof args?.status === 'string' ? { status: args.status } : {});
  const body = bodyOf(answer);
  if (answer?.statusCode !== 200 || !body) return { error_code: 'UNAVAILABLE' };
  return { roles: (body.roles ?? []).map((r) => pick(r, ['role_id', 'job_title', 'level', 'status', 'candidate_count', 'overdue_count', 'due_soon_count', 'opened_at'])) };
}

const sastTime = (iso) => {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return new Date(t + 2 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ');
};

export async function candidate_interviews(args, context) {
  const id = typeof args?.candidate_id === 'string' ? args.candidate_id : '';
  if (!/^CAND-[A-Z0-9]{1,40}$/.test(id)) return { error_code: 'NOT_FOUND' };
  const got = await ddb.send(new GetItemCommand({ TableName: STATE(), Key: marshall({ PK: `CANDIDATE#${id}`, SK: 'SAGA' }) }));
  const saga = got.Item ? unmarshall(got.Item) : null;
  if (!saga || !ownsRow(saga, context.tenantId)) return { error_code: 'NOT_FOUND' };
  // NH-305 rule 5: a hiring manager gets only their own candidate (panel-only, another manager's: the same NOT_FOUND, no audit row).
  const hm = context.asker === 'hiringManager';
  if (hm && !(isManager(context.event) && hiringManagerOf(saga, callerId(context.event)))) return { error_code: 'NOT_FOUND' };
  const rows = (await candidateRows(id)).filter((r) => ownsRow(r, context.tenantId));
  const ivs = rows.filter((r) => String(r.SK).startsWith('INTERVIEW#')).sort((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt));
  const votes = rows.filter((r) => String(r.SK).startsWith('VOTE#'));
  // The versions the scores screen uses (the candidate's lock, else the active one), read only: this role never writes the state table.
  const { settings } = await settingsForRead(context.tenantId, saga);
  const seesVotes = !hm || canDecide(context.event, saga, decisionDeciderOf(settings, saga));
  const interviews = ivs.map((iv) => {
    const n = interviewNumbers(iv, criteriaOf(iv, settings, DEFAULTS), votes);
    if (!seesVotes) return { interview_id: iv.interviewId, type: iv.interviewType ?? null, status: iv.status ?? null, at: sastTime(iv.scheduledAt) };
    return {
      interview_id: iv.interviewId, type: iv.interviewType ?? null, status: iv.status ?? null, at: sastTime(iv.scheduledAt),
      vote_count: n.votes.length, pending_count: n.pending, ...(n.votes.length >= 2 ? { overall: oneDecimal(n.overall) } : {}),
    };
  });
  try {
    const at = new Date().toISOString();
    await ddb.send(new PutItemCommand({
      TableName: AUDIT(),
      Item: marshall({ pk: `talentflow#tool#${callerId(context.event)}`, sk: `${at}#${id}`, tool: 'candidate_interviews', candidate_id: id, person_id: callerId(context.event), at, tenant_id: context.tenantId }),
    }));
  } catch (err) {
    console.error(JSON.stringify({ event: 'tool_audit_error', error: err?.name ?? 'Error' }));
  }
  return { candidate_id: id, interviews };
}

export async function list_offers(_args, context) {
  const answer = await listOffers(ctxOf(context), {});
  const body = bodyOf(answer);
  if (answer?.statusCode !== 200 || !body) return { error_code: 'UNAVAILABLE' };
  return { offers: (body.offers ?? []).map((o) => pick(o, ['offer_id', 'candidate_name', 'role_title', 'state', 'expires_at', 'drafted_by_me'])) };
}

/** NH-305 rule 6a: a hiring manager's flags carry stage and time facts only, never a score or an average (a key that names one is dropped). */
const SCORE_KEY = /score|average|overall|vote|rating/i;
const withoutScores = (facts) => (facts && typeof facts === 'object' && !Array.isArray(facts) ? Object.fromEntries(Object.entries(facts).filter(([k]) => !SCORE_KEY.test(k))) : facts);

export async function list_flags(_args, context) {
  // D-5: the tiles Lambda's own answer, asked with the asker's own verified claims and nothing else (no query from the model).
  const claims = context.event?.requestContext?.authorizer?.jwt?.claims ?? {};
  const event = {
    version: '2.0', routeKey: 'GET /v1/intelligence/tiles', rawPath: '/v1/intelligence/tiles', rawQueryString: '', headers: {},
    requestContext: { http: { method: 'GET', path: '/v1/intelligence/tiles' }, routeKey: 'GET /v1/intelligence/tiles', authorizer: { jwt: { claims } } },
  };
  let body = null;
  try {
    const res = await invoke({ FunctionName: TILES(), Payload: new TextEncoder().encode(JSON.stringify(event)) });
    if (res.FunctionError) return { error_code: 'UNAVAILABLE' };
    const out = JSON.parse(new TextDecoder().decode(res.Payload));
    if (out?.statusCode !== 200) return { error_code: 'UNAVAILABLE' };
    body = JSON.parse(out.body);
  } catch {
    return { error_code: 'UNAVAILABLE' };
  }
  const tiles = (body?.tiles ?? []).filter((t) => t?.entityType === 'CANDIDATE' && t.mode !== 'aggregate' && typeof t.ruleId === 'string');
  const flags = tiles.map((t) => ({
    rule_id: t.ruleId, candidate_id: t.entityId, candidate_name: t.entityName, stage: t.currentStage ?? null,
    ...(namesAPerson(t.ruleId) ? {} : { title: t.title }),
    ...(t.why?.facts ? { facts: context.asker === 'hiringManager' ? withoutScores(t.why.facts) : t.why.facts } : {}),
  }));
  const result = { flags };
  Object.defineProperty(result, SCREEN, { value: tiles.map((t) => t.title ?? flagTitle(t.ruleId) ?? ''), enumerable: false });
  return result;
}

/** NH-305 rule 6: the feedback the asker still owes, from the same code as GET /v1/feedback-due. */
export const MY_FEEDBACK_DUE_TOOL_DEFINITION = {
  name: 'my_feedback_due',
  description: 'List the interviews the asker still owes panel feedback on: interview id, candidate name, role title, interview type, time and due date.',
  input_schema: { type: 'object', properties: {} },
};
export async function my_feedback_due(_args, context) {
  let answer;
  try { answer = await feedbackDue(context.event); } catch { return { error_code: 'UNAVAILABLE' }; }
  const body = bodyOf(answer);
  if (answer?.statusCode !== 200 || !body) return { error_code: 'UNAVAILABLE' };
  return {
    items: (body.items ?? []).map((i) => ({
      interview_id: i.interview_id, candidate_first: i.candidate_first ?? null, candidate_last: i.candidate_last ?? null, role_title: i.role_title ?? null,
      type: i.type ?? null, at: i.at ? sastTime(i.at) : null, due_at: i.due_at ?? null,
    })),
  };
}

const CODES = { 404: 'NOT_FOUND', 429: 'RATE_LIMITED' };
export async function summarise_interview_notes(args, context) {
  const interviewId = typeof args?.interview_id === 'string' ? args.interview_id : '';
  // The chat hands in the one function the button also uses (index.mjs), so every check, the instruction text and the count are the same.
  if (typeof context.summariseNotes !== 'function') return { error_code: 'UNAVAILABLE' };
  const answer = await context.summariseNotes({ event: context.event, interviewId, checkRateLimit: context.checkRateLimit });
  const body = bodyOf(answer);
  if (answer?.statusCode === 200 && body?.status === 'DONE' && typeof body.summary === 'string') {
    const result = { shown: true };
    Object.defineProperty(result, SUMMARY, { value: body.summary, enumerable: false });
    return result;
  }
  if (answer?.statusCode === 200) return { error_code: 'AI_OFF' };
  if (typeof body?.code === 'string') return { error_code: body.code };
  if (CODES[answer?.statusCode]) return { error_code: CODES[answer.statusCode] };
  return { error_code: answer?.statusCode === 403 ? 'NOT_ALLOWED' : 'UNAVAILABLE' };
}

async function propose(context, type, args) {
  const { proposeAction } = await import('../shared/proposals.mjs');
  return proposeAction(ctxOf(context), { type, params: args });
}

export const READS = {
  summarise_interview_notes,
  propose_move_stage: (args, context) => propose(context, 'MOVE_STAGE', args),
  propose_not_hired: (args, context) => propose(context, 'NOT_HIRED', args),
  propose_draft_offer: (args, context) => propose(context, 'DRAFT_OFFER', args),
  propose_add_candidate: (args, context) => propose(context, 'ADD_CANDIDATE', args), list_candidates, list_roles, candidate_interviews, list_offers, list_flags, my_feedback_due };
