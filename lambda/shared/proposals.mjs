/**
 * REC-10: proposals. A person (through Ask Batsi, later a customer's agent through REC-11) asks for one Recruitment action; this
 * file only checks that the ask is one of the four allowed kinds, checks its fields against that kind's schema, and writes one
 * PENDING_APPROVAL row to naleko-pending-actions. It never runs anything: it calls no core, writes no candidate, offer or setting,
 * and makes no model call. A different Recruiter approves on approveAgentAction's route, and runApprovedAction runs the core there.
 *
 *   proposeAction(ctx, { type, params }) -> { status: 'PENDING_APPROVAL', action_id } | { error_code }
 *
 * ctx = { tenantId, personId, event }: the company and the person come from the asker's own sign-in, never from `params`.
 * The caller (a chat tool) has already checked the role and the Recruitment module. Codes only: UNKNOWN_PROPOSAL (a type that is
 * not one of the four), INVALID_PROPOSAL (the fields do not fit the schema), NOT_FOUND (the candidate or role is not in the
 * asker's company), UNAVAILABLE (the row could not be written).
 */
import { DynamoDBClient, GetItemCommand, PutItemCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { randomUUID } from 'node:crypto';
import { ownsRow, stampTenant } from './tenant.mjs';
import { normaliseStage } from './recruitment-stages.mjs';
import { REASONS } from './recruitment-settings.mjs';

const db = new DynamoDBClient({ region: process.env.AWS_REGION ?? 'af-south-1' });
const PENDING = () => process.env.PENDING_ACTIONS_TABLE ?? 'naleko-pending-actions';
const STATE = () => process.env.STATE_TABLE_NAME ?? 'talent-flow-state';
const ROLES = () => process.env.ROLES_TABLE_NAME ?? 'talent-flow-roles';

/** A pending proposal waits this long, then reads as EXPIRED (no job: approveAgentAction reads expiresAt). */
export const PROPOSAL_DAYS = 14;
export const PROPOSAL_TYPES = Object.freeze(['MOVE_STAGE', 'NOT_HIRED', 'DRAFT_OFFER', 'ADD_CANDIDATE']);
const OPEN_STAGES = ['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER'];

const str = (min, max) => ({ type: 'string', minLength: min, maxLength: max });
const id = str(1, 64);

/** One JSON schema per type. additionalProperties is false everywhere: a field that is not listed is refused, never dropped. */
export const PROPOSAL_SCHEMAS = Object.freeze({
  MOVE_STAGE: {
    type: 'object', additionalProperties: false, required: ['candidate_id', 'to', 'reason'],
    properties: { candidate_id: id, to: { type: 'string', enum: OPEN_STAGES }, reason: str(1, 1000) },
  },
  NOT_HIRED: {
    type: 'object', additionalProperties: false, required: ['candidate_id', 'reason'],
    properties: { candidate_id: id, reason: { type: 'string', enum: REASONS }, note: str(0, 1000) },
  },
  DRAFT_OFFER: {
    type: 'object', additionalProperties: false, required: ['candidate_id', 'salary', 'start_date', 'expiry_date'],
    properties: { candidate_id: id, salary: { type: 'number' }, currency: str(3, 3), start_date: str(10, 10), expiry_date: str(10, 10), benefits: str(0, 2000) },
  },
  ADD_CANDIDATE: {
    type: 'object', additionalProperties: false, required: ['first_name', 'last_name', 'email', 'role_id'],
    properties: { first_name: str(1, 80), last_name: str(1, 80), email: str(3, 254), role_id: id, phone: str(1, 30), source: str(1, 80) },
  },
});

const isType = (spec, v) => (spec.type === 'string' ? typeof v === 'string' : spec.type === 'number' ? typeof v === 'number' && Number.isFinite(v) : false);

/** True when `params` fits the schema of `type`. A type with no schema fits nothing. */
export function paramsFit(type, params) {
  const schema = Object.prototype.hasOwnProperty.call(PROPOSAL_SCHEMAS, type) ? PROPOSAL_SCHEMAS[type] : null;
  if (!schema || !params || typeof params !== 'object' || Array.isArray(params)) return false;
  for (const k of Object.keys(params)) if (!Object.prototype.hasOwnProperty.call(schema.properties, k)) return false;
  for (const k of schema.required) if (params[k] === undefined) return false;
  for (const [k, spec] of Object.entries(schema.properties)) {
    const v = params[k];
    if (v === undefined) continue;
    if (!isType(spec, v)) return false;
    if (spec.type === 'string') {
      if (v.length < (spec.minLength ?? 0) || v.length > (spec.maxLength ?? Infinity)) return false;
      if (spec.enum && !spec.enum.includes(v)) return false;
    }
  }
  return true;
}

const nameOfCandidate = (row) => [row.firstName, row.lastName].filter(Boolean).join(' ');

async function candidateOf(ctx, candidateId) {
  const got = await db.send(new GetItemCommand({ TableName: STATE(), Key: marshall({ PK: `CANDIDATE#${candidateId}`, SK: 'SAGA' }), ConsistentRead: true }));
  const row = got.Item ? unmarshall(got.Item) : null;
  return row && ownsRow(row, ctx.tenantId) ? row : null;
}

async function roleOf(ctx, roleId) {
  const got = await db.send(new GetItemCommand({ TableName: ROLES(), Key: marshall({ pk: `TENANT#${ctx.tenantId}`, sk: `ROLE#${roleId}` }) }));
  const row = got.Item ? unmarshall(got.Item) : null;
  return row && ownsRow(row, ctx.tenantId) && row.role_id === roleId ? row : null;
}

/** Checks the ask and stores one waiting row. Writes nothing else. Never throws: a failure is a code. */
export async function proposeAction(ctx, ask) {
  const type = ask?.type;
  if (typeof type !== 'string' || !PROPOSAL_TYPES.includes(type)) return { error_code: 'UNKNOWN_PROPOSAL' };
  const params = ask?.params;
  if (!paramsFit(type, params)) return { error_code: 'INVALID_PROPOSAL' };
  try {
    let who;
    if (type === 'ADD_CANDIDATE') {
      // No candidate yet: the role is read instead, the way addCandidate reads it, and the name is the one proposed.
      if (!(await roleOf(ctx, params.role_id))) return { error_code: 'NOT_FOUND' };
      who = { candidate_name: `${params.first_name.trim()} ${params.last_name.trim()}`.trim() };
    } else {
      const row = await candidateOf(ctx, params.candidate_id);
      if (!row) return { error_code: 'NOT_FOUND' };
      const stage = normaliseStage(row);
      who = { candidate_id: params.candidate_id, candidate_name: nameOfCandidate(row), ...(stage ? { expected: stage } : {}) };
    }
    const actionId = randomUUID();
    const now = new Date();
    const item = stampTenant({
      actionId, type, params, ...who,
      proposed_by_kind: 'BATSI', proposed_by_id: 'ask-batsi', proposed_by_person: ctx.personId,
      status: 'PENDING_APPROVAL', createdAt: now.toISOString(), expiresAt: Math.floor(now.getTime() / 1000) + PROPOSAL_DAYS * 24 * 60 * 60,
    }, ctx.tenantId);
    await db.send(new PutItemCommand({ TableName: PENDING(), Item: marshall(item, { removeUndefinedValues: true }), ConditionExpression: 'attribute_not_exists(actionId)' }));
    return { status: 'PENDING_APPROVAL', action_id: actionId };
  } catch (err) {
    console.error('proposeAction failed', { errorName: err?.name ?? 'Error' });
    return { error_code: 'UNAVAILABLE' };
  }
}
