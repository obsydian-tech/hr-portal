/**
 * NH-53: tool-resolver.mjs
 *
 * Maps Claude tool_use responses to Agent API HTTP calls.
 * Staff-ID scoping (NH-53): every call that filters by HR clerk includes
 * `created_by` sourced ONLY from the Cognito JWT — never from Claude's output.
 *
 * HITL gate: onboard_new_employee returns a draft payload and NEVER calls the
 * agent API directly — the HR clerk must confirm via the frontend (NH-58).
 */

import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { listPeople } from './people.mjs';
import { isRecruiter, callerId } from '../shared/recruitment-access.mjs';
import { requireModule } from '../shared/modules.mjs';
import { proposeAction } from '../shared/proposals.mjs';
import { listCandidates } from '../shared/recruitment-actions/candidate-list.mjs';
import { listRoles } from '../shared/recruitment-actions/roles-read.mjs';

const sm = new SecretsManagerClient({ region: process.env.AWS_REGION ?? 'af-south-1' });
const AGENT_API_BASE          = process.env.AGENT_API_BASE_URL ?? 'https://fou21cj8tj.execute-api.af-south-1.amazonaws.com';
const SECRET_NAME             = process.env.AGENT_API_KEY_SECRET_NAME ?? 'naleko/agent/api-key';

// Module-level cache — survives warm Lambda invocations
let _cachedApiKey = null;

// ─── REC-10: default-deny tool list ───────────────────────────────────────────
//
// Every tool has a kind in TOOL_KINDS. A name that is not in it (or has no kind) runs nothing and writes nothing: the model gets
// { error_code: 'UNKNOWN_TOOL' }. This replaces the old gate by name prefix, which let any name that missed the prefixes run.
//   READ     runs and answers data
//   DRAFT    runs and answers a draft for a person to confirm on screen (onboard_new_employee); it never submits
//   PROPOSE  writes one waiting proposal row through proposeAction() and nothing else; a different Recruiter approves it
//   PARK     (talentFlowAiChat only)

/**
 * Fetch the agent API key from Secrets Manager (cached per warm container).
 * ONB-22: `fresh` reads it again, for after a rotation.
 * @returns {Promise<string>}
 */
async function getApiKey(fresh = false) {
  if (_cachedApiKey && !fresh) return _cachedApiKey;
  const result = await sm.send(new GetSecretValueCommand({ SecretId: SECRET_NAME }));
  _cachedApiKey = result.SecretString;
  return _cachedApiKey;
}


const OUR_TEXTS = ['No verifications found for employee', 'Not found', 'Forbidden'];
/** CHAT-09: the thrown error keeps its message and also carries the status and, when it is one of our fixed texts, that text. */
async function failure(res, verb, path) {
  const err = new Error(`Agent API ${verb} ${path} failed: ${res.status} ${res.statusText}`);
  err.status = res.status;
  try {
    const body = await res.json();
    const text = body?.message ?? body?.error;
    if (OUR_TEXTS.includes(text)) err.apiText = text;
  } catch { /* no body */ }
  return err;
}

/**
 * One call to the Agent API. A 401 or 403 means the key may have rotated since this container read it: read it again and
 * try once more. Any other answer, and a second 401 or 403, is the answer (no loop).
 */
async function agentCall(method, path, body) {
  const send = async (apiKey) => fetch(`${AGENT_API_BASE}${path}`, {
    method,
    headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  let res = await send(await getApiKey());
  if (res.status === 401 || res.status === 403) res = await send(await getApiKey(true));
  if (!res.ok) throw await failure(res, method, path);
  return res.json();
}

/**
 * Make an authenticated GET request to the Agent API.
 * @param {string} path
 * @returns {Promise<object>}
 */
export async function agentGet(path) {
  return agentCall('GET', path);
}

/**
 * Make an authenticated POST request to the Agent API.
 * @param {string} path
 * @param {object} body
 * @returns {Promise<object>}
 */
export async function agentPost(path, body) {
  return agentCall('POST', path, body);
}

/**
 * Tool definitions exposed to Claude (used to build the `tools` array in NH-54).
 * Listed here so tool-resolver is the single source of truth.
 */
export const TOOL_DEFINITIONS = [
  {
    name: 'list_employees',
    description: 'List the company\'s new employees in HR home\'s order, with counts by step and the overdue count over everyone the filters keep. Each person has name, department, job title, step, start and due dates (also written out), whether documents are overdue, HR partner and employee_id.',
    input_schema: {
      type: 'object',
      properties: {
        step: { type: 'array', items: { type: 'string', enum: ['Invited', 'Documents', 'In review', 'Verified'] } },
        department: { type: 'string' },
        starts_from: { type: 'string', description: 'YYYY-MM-DD, included' },
        starts_to: { type: 'string', description: 'YYYY-MM-DD, included' },
        no_start_date: { type: 'boolean' },
        overdue: { type: 'boolean' },
        hr_partner_is_me: { type: 'boolean' },
        added_by_me: { type: 'boolean' },
        sort: { type: 'string', enum: ['start', 'added', 'name'] },
        limit: { type: 'number', description: 'People to show, at most 20 (default 20)' },
      },
    },
  },
  {
    name: 'get_employee',
    description: 'Get what the person page shows about one person: name, email, job title, department, HR partner, step, start and due dates, risk, each document with its check and HR\'s decision, and whether the person is ready to start, with reasons.',
    input_schema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Employee ID e.g. EMP-0000012' } },
      required: ['id'],
    },
  },
  {
    name: 'assess_employee_risk',
    description: 'Run Bedrock risk classification for an employee.',
    input_schema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Employee ID' } },
      required: ['id'],
    },
  },
  {
    name: 'list_verifications',
    description: 'List document verifications, optionally filtered by status. For a question about one person, pass employee_id: the answer then holds that one person\'s documents with their check.',
    input_schema: {
      type: 'object',
      properties: {
        status:  { type: 'string', enum: ['PENDING', 'PROCESSING', 'PASSED', 'FAILED', 'MANUAL_REVIEW'] },
        waiting: { type: 'boolean', description: 'Only the documents waiting for HR to decide' },
        employee_id: { type: 'string', description: 'Employee ID e.g. EMP-0000012. Use it for a question about one person.' },
        limit:  { type: 'number' },
      },
    },
  },
  {
    name: 'get_verification_summary',
    description: 'Get a plain-English Bedrock summary for a single verification.',
    input_schema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Verification ID' } },
      required: ['id'],
    },
  },
  {
    name: 'query_audit_log',
    description: 'Query the audit log for an employee.',
    input_schema: {
      type: 'object',
      properties: { employeeId: { type: 'string' } },
      required: ['employeeId'],
    },
  },
  {
    name: 'get_high_risk_report',
    description: 'Returns ALL employees grouped by risk band (HIGH/MEDIUM/LOW/NO_DATA). Use this instead of calling assess_employee_risk per employee — avoids N+1 Bedrock calls for Template 1.',
    input_schema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  {
    name: 'onboard_new_employee',
    description: 'Draft a new employee record for HR clerk review. DOES NOT submit — returns draft for human confirmation.',
    input_schema: {
      type: 'object',
      properties: {
        firstName:   { type: 'string' },
        lastName:    { type: 'string' },
        email:       { type: 'string' },
        department:  { type: 'string' },
        role:        { type: 'string' },
        phoneNumber: { type: 'string' },
      },
      required: ['firstName', 'lastName', 'email', 'department', 'role'],
    },
  },
];

/**
 * REC-10: the six Recruitment tools. The model sees them only when the asker is a Recruiter of a company with Recruitment on
 * (see toolDefinitionsFor); for anyone else the list is exactly TOOL_DEFINITIONS plus show_records, as before.
 * A propose tool only writes a waiting proposal. A different Recruiter approves it on the app's approve screen; nothing changes before that.
 */
export const RECRUITMENT_TOOL_DEFINITIONS = [
  {
    name: 'list_candidates',
    description: 'List the company\'s candidates in the order the Recruitment board uses, with counts. Each candidate has id, name, stage, role, level, source and whether a Not hired decision is waiting. Use it to find a candidate\'s id before proposing a change.',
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
    description: 'List the company\'s open or closed roles with their id, title, level and candidate counts. Use it to find a role\'s id before proposing a new candidate.',
    input_schema: {
      type: 'object',
      properties: { status: { type: 'string', enum: ['OPEN', 'CLOSED'] } },
    },
  },
  {
    name: 'propose_move_stage',
    description: 'Propose moving one candidate one step along the stages (Applied, Screening, Interview, Offer), forward or back. This only writes a proposal: nothing changes until a different Recruiter approves it.',
    input_schema: {
      type: 'object',
      properties: {
        candidate_id: { type: 'string', description: 'The candidate id from list_candidates' },
        to: { type: 'string', enum: ['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER'] },
        reason: { type: 'string', description: 'Why, in one or two sentences' },
      },
      required: ['candidate_id', 'to', 'reason'],
    },
  },
  {
    name: 'propose_not_hired',
    description: 'Propose recording a Not hired decision for one candidate, with a reason. This only writes a proposal: nothing changes until a different Recruiter approves it, and a second person still confirms the decision on screen if the company\'s rules ask for it.',
    input_schema: {
      type: 'object',
      properties: {
        candidate_id: { type: 'string', description: 'The candidate id from list_candidates' },
        reason: { type: 'string', enum: ['NOT_RIGHT_SKILLS', 'NOT_RIGHT_EXPERIENCE', 'CHOSE_ANOTHER', 'WITHDREW', 'SALARY_MISMATCH', 'DID_NOT_ATTEND', 'ROLE_CLOSED', 'OTHER'] },
        note: { type: 'string', description: 'An optional note, at most 1000 characters' },
      },
      required: ['candidate_id', 'reason'],
    },
  },
  {
    name: 'propose_draft_offer',
    description: 'Propose drafting an offer for one candidate who is in the Offer stage. This only writes a proposal: when a different Recruiter approves it, a draft offer is made. Nothing is sent to the candidate.',
    input_schema: {
      type: 'object',
      properties: {
        candidate_id: { type: 'string', description: 'The candidate id from list_candidates' },
        salary: { type: 'number', description: 'Yearly salary as a number' },
        currency: { type: 'string', description: 'Three capital letters, for example ZAR' },
        start_date: { type: 'string', description: 'YYYY-MM-DD, in the future' },
        expiry_date: { type: 'string', description: 'YYYY-MM-DD, in the future and not after the start date' },
        benefits: { type: 'string' },
      },
      required: ['candidate_id', 'salary', 'start_date', 'expiry_date'],
    },
  },
  {
    name: 'propose_add_candidate',
    description: 'Propose adding a new candidate to an open role, who starts in Applied. This only writes a proposal: nothing is added until a different Recruiter approves it.',
    input_schema: {
      type: 'object',
      properties: {
        first_name: { type: 'string' },
        last_name: { type: 'string' },
        email: { type: 'string' },
        role_id: { type: 'string', description: 'The role id from list_roles' },
        phone: { type: 'string' },
        source: { type: 'string' },
      },
      required: ['first_name', 'last_name', 'email', 'role_id'],
    },
  },
];

/**
 * REC-10: what the model is given. Today's tools for everyone; the six more only for a Recruiter of a company with Recruitment on.
 * `event` is the asker's own sign-in event, never anything the model sent.
 */
export async function toolDefinitionsFor(event, base = TOOL_DEFINITIONS) {
  if (!isRecruiter(event)) return base;
  const off = await requireModule(event, 'recruitment');
  return off ? base : [...base, ...RECRUITMENT_TOOL_DEFINITIONS];
}

/**
 * Build the URL-safe query string from a plain object (omits undefined/null).
 * @param {Record<string, string|number|undefined>} params
 * @returns {string}  e.g. "?limit=20&created_by=AS00004"
 */
function qs(params) {
  const pairs = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
  return pairs.length ? `?${pairs.join('&')}` : '';
}

/**
 * TOOL_MAP — maps tool names to resolver functions.
 * Each function receives (args, context) where context.staffId is the
 * Cognito JWT `custom:staff_id` claim (sourced in index.mjs, NH-53).
 *
 * Rule: context.staffId is ONLY sourced from the JWT — never from Claude.
 */
export const TOOL_MAP = {
  /**
   * CHAT-09: reads the company's list (every page, HR home's order); "mine" is decided here from the signed-in clerk, never from model input.
   */
  list_employees: (args, context) => listPeople(args, context, agentGet),

  get_employee: (args, _context) =>
    agentGet(`/agent/v1/employees/${encodeURIComponent(args.id)}`),

  assess_employee_risk: (args, _context) =>
    agentPost(`/agent/v1/employees/${encodeURIComponent(args.id)}/assess-risk`, {}),

  list_verifications: (args, _context) =>
    agentGet(`/agent/v1/verifications${qs({ status: args.status, waiting: args.waiting === true ? 'true' : undefined, limit: args.limit, employee_id: args.employee_id })}`),

  get_verification_summary: (args, _context) =>
    agentGet(`/agent/v1/verifications/${encodeURIComponent(args.id)}/summary`),

  /**
   * NH-53: always appends staffId so the audit log query is clerk-scoped.
   */
  query_audit_log: (args, context) =>
    agentGet(`/agent/v1/audit-log${qs({ employeeId: args.employeeId, staffId: context.staffId })}`),

  /**
   * NH-55: single call returns all employees grouped by risk band.
   * Prevents N+1 Bedrock calls for Template 1 ("show me HIGH risk employees").
   */
  get_high_risk_report: (_args, _context) =>
    agentGet('/agent/v1/employees/risk-report'),

  /**
   * HITL gate (NH-53 / NH-58): NEVER calls agentPost.
   * Returns { hitl: true, draft: { ... } } — frontend must confirm before submission.
   */
  // NH-58: draft keys mapped to snake_case to match createEmployee Lambda expectations.
  // confirmEndpoint targets the employees API (Cognito JWT, not agent x-api-key).
  onboard_new_employee: (args, _context) => ({
    hitl:    true,
    draft:   {
      first_name:  args.firstName,
      last_name:   args.lastName,
      email:       args.email,
      department:  args.department,
      job_title:   args.role ?? '',
      phone:       args.phoneNumber ?? '',
    },
    message: 'Please review the employee details above and confirm to proceed with onboarding.',
  }),

  // REC-10: Recruitment reads. They call the same read cores the screens use, as the asker (ctx from the asker's own sign-in).
  list_candidates: (args, context) => recruitmentRead(context, (ctx) => listCandidates(ctx, {
    ...(typeof args?.stage === 'string' ? { stage: args.stage } : {}),
    ...(typeof args?.role_id === 'string' ? { role_id: args.role_id } : {}),
    ...(typeof args?.search === 'string' ? { search: args.search } : {}),
    limit: String(Math.min(Math.max(Number.isFinite(Number(args?.limit)) ? Math.floor(Number(args.limit)) : 25, 1), 50)),
  })),
  list_roles: (args, context) => recruitmentRead(context, (ctx) => listRoles(ctx, typeof args?.status === 'string' ? { status: args.status } : {})),

  // REC-10: Recruitment proposals. proposeAction writes one waiting row and nothing else; nothing runs until a person approves.
  propose_move_stage: (args, context) => recruitmentPropose(context, 'MOVE_STAGE', args),
  propose_not_hired: (args, context) => recruitmentPropose(context, 'NOT_HIRED', args),
  propose_draft_offer: (args, context) => recruitmentPropose(context, 'DRAFT_OFFER', args),
  propose_add_candidate: (args, context) => recruitmentPropose(context, 'ADD_CANDIDATE', args),
};

/** REC-10: what each tool is. Every TOOL_MAP name is here and nothing else is. */
export const TOOL_KINDS = Object.freeze({
  list_employees: 'READ',
  get_employee: 'READ',
  assess_employee_risk: 'READ',
  list_verifications: 'READ',
  get_verification_summary: 'READ',
  query_audit_log: 'READ',
  get_high_risk_report: 'READ',
  onboard_new_employee: 'DRAFT',
  list_candidates: 'READ',
  list_roles: 'READ',
  propose_move_stage: 'PROPOSE',
  propose_not_hired: 'PROPOSE',
  propose_draft_offer: 'PROPOSE',
  propose_add_candidate: 'PROPOSE',
});

/**
 * REC-10: the Recruitment tools are for a Recruiter of a company with Recruitment on, the asker's own sign-in event decided here.
 * Anyone else gets a code and nothing is read or written.
 */
async function recruitmentCtx(context) {
  const event = context?.event;
  if (!event || !isRecruiter(event)) return null;
  if (await requireModule(event, 'recruitment')) return null;
  const personId = callerId(event);
  if (!personId || typeof context.tenantId !== 'string') return null;
  return { tenantId: context.tenantId, personId, event };
}

async function recruitmentRead(context, read) {
  const ctx = await recruitmentCtx(context);
  if (!ctx) return { error_code: 'NOT_ALLOWED' };
  const answer = await read(ctx);
  let body = null;
  try { body = JSON.parse(answer?.body ?? 'null'); } catch { body = null; }
  if (answer?.statusCode === 200 && body && typeof body === 'object') return body;
  return { error_code: answer?.statusCode === 404 ? 'NOT_FOUND' : 'UNAVAILABLE' };
}

async function recruitmentPropose(context, type, args) {
  const ctx = await recruitmentCtx(context);
  if (!ctx) return { error_code: 'NOT_ALLOWED' };
  return proposeAction(ctx, { type, params: args });
}

/**
 * Dispatch a Claude tool_use block to the appropriate agent API call.
 *
 * REC-10: default-deny. A name with no kind in TOOL_KINDS (or not in TOOL_MAP) runs nothing and writes nothing.
 *
 * @param {string} toolName   - The tool name Claude selected.
 * @param {object} args       - The input arguments Claude provided.
 * @param {{ staffId: string, tenantId: string, event: object }} context - Caller context sourced from the Cognito JWT.
 * @returns {Promise<object>}
 */
export async function resolveToolCall(toolName, args, context) {
  const has = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
  if (!has(TOOL_KINDS, toolName) || !has(TOOL_MAP, toolName) || !['READ', 'DRAFT', 'PROPOSE'].includes(TOOL_KINDS[toolName])) {
    return { error_code: 'UNKNOWN_TOOL' };
  }
  return TOOL_MAP[toolName](args ?? {}, context);
}
