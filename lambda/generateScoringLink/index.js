'use strict';

/**
 * generateScoringLink Lambda
 * Phase E — D004 hybrid panel model (email-link panel members)
 *
 * Trigger: POST /v1/candidates/{id}/scoring-links (HTTP API v2, Cognito JWT authorizer)
 *
 * Body:
 *   {
 *     panelMemberId:    string,  // unique id for this panelist (email works as id)
 *     panelMemberEmail: string,
 *     panelMemberName:  string,
 *     panelMemberRole:  string,
 *     tenantId:         string,
 *     interviewId?:     string   // optional — links token to a specific interview round
 *   }
 *
 * Steps:
 *   1. Validate required fields
 *   2. Confirm candidate SAGA record exists (fail early if not)
 *   3. Generate a cryptographically random UUID token
 *   4. Compute TTL = now + TOKEN_TTL_DAYS (default: 7 days)
 *   5. Write TWO DynamoDB records atomically:
 *        a) Candidate-indexed:  PK=CANDIDATE#{candidateId}, SK=SCORING_LINK#{token}
 *           → enables getPanelMembers to list all email-link members for a candidate
 *        b) Token-indexed:      PK=SCORING_LINK#{token}, SK=META
 *           → enables O(1) token validation in submitVoteByToken (no scan)
 *   6. Return { token, scoringUrl, expiresAt }
 *
 * Security:
 *   - Tokens are UUIDv4 (122 bits of randomness) — not guessable
 *   - Both DDB records share the same TTL epoch value — DynamoDB TTL cleans up automatically
 *   - submitVoteByToken is the ONLY consumer of SCORING_LINK#{token} records
 *   - Duplicate call for same panelMemberId + candidateId returns the existing token
 *     (idempotent — does not generate a new token if one already exists and hasn't expired)
 *
 * Env vars:
 *   STATE_TABLE_NAME  — talent-flow-state
 *   FRONTEND_URL      — base URL used to build the scoring link (set per environment by Terraform)
 *   TOKEN_TTL_DAYS    — days before token expires (default: 7)
 */

const {
  DynamoDBClient,
  GetItemCommand,
  PutItemCommand,
  QueryCommand,
} = require('@aws-sdk/client-dynamodb');
const { marshall, unmarshall } = require('@aws-sdk/util-dynamodb');
const { randomUUID } = require('crypto');
const { tenantHelper } = require('../shared/tf-tenant.js');

const dynamo = new DynamoDBClient({});

const STATE_TABLE  = process.env.STATE_TABLE_NAME || 'talent-flow-state';
// BE-15: a setting that names one environment has no fallback value. A missing
// one stops the Lambda when it starts, with one clear line in the log.
function requireSetting(name) {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing setting ${name}`);
    throw new Error(`Missing setting ${name}`);
  }
  return value;
}

const FRONTEND_URL = requireSetting('FRONTEND_URL');
const TTL_DAYS     = parseInt(process.env.TOKEN_TTL_DAYS || '7', 10);

// ── Helpers ───────────────────────────────────────────────────────────────────
const ok         = (body) => ({ statusCode: 201, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const badRequest = (msg)  => ({ statusCode: 400, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: msg }) });
const notFound   = (msg)  => ({ statusCode: 404, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: msg }) });
const serverError= (msg)  => ({ statusCode: 500, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: msg }) });

// ── Main handler ──────────────────────────────────────────────────────────────
exports.handler = async (event) => {
  // REC-01: only a Recruiter (HR with the Recruitment tick) may do this. The role answer comes first, before any AWS call.
  const RA = await import('../shared/recruitment-access.mjs');
  const notRecruiter = RA.requireRecruiter(event);
  if (notRecruiter) return notRecruiter;
  // TEN-03: the company comes from the sign-in only. tenantId in the body is not read.
  const T = await tenantHelper();
  const { tenantId, refusal } = T.requireTenant(event);
  if (refusal) return refusal;
  // MOD-01: Recruitment must be on for the company (after the company check, before any other AWS call).
  const { requireModule } = await import('../shared/modules.mjs');
  const moduleOff = await requireModule(event, 'recruitment');
  if (moduleOff) return moduleOff;

  const candidateId = event.pathParameters?.id;
  if (!candidateId) return badRequest('Missing candidateId path parameter');

  const createdBy = T.userIdOf(event) || 'unknown';

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return badRequest('Invalid JSON body');
  }

  const { panelMemberId, panelMemberEmail, panelMemberName, panelMemberRole, interviewId } = body;

  // REC-07: a guest link for one interview, stored hashed; the raw token is in this answer only.
  if (panelMemberId === undefined) {
    const { createHash, randomBytes } = require('crypto');
    const j = (statusCode, b) => ({ statusCode, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    let saga;
    try {
      const r = await dynamo.send(new GetItemCommand({ TableName: STATE_TABLE, Key: marshall({ PK: `CANDIDATE#${candidateId}`, SK: 'SAGA' }) }));
      saga = r.Item ? unmarshall(r.Item) : null;
    } catch (err) { console.error('Failed to read the candidate', { error: err.name }); return serverError('Failed to generate scoring link'); }
    if (!saga || !T.ownsRow(saga, tenantId)) return T.notFound();
    if (typeof body.interview_id !== 'string' || !body.interview_id) return j(400, { error: 'Bad request', code: 'INVALID_FIELD', field: 'interview_id' });
    const ivRes = await dynamo.send(new GetItemCommand({ TableName: STATE_TABLE, Key: marshall({ PK: `CANDIDATE#${candidateId}`, SK: `INTERVIEW#${body.interview_id}` }) }));
    const iv = ivRes.Item ? unmarshall(ivRes.Item) : null;
    if (!iv || !T.ownsRow(iv, tenantId)) return T.notFound();
    // INT-01 (R-3): a guest of an interview booked the new way comes with the booking; no token is made here.
    if (iv.sequence !== undefined && iv.sequence !== null) return j(409, { error: 'Conflict', code: 'USE_BOOKING' });
    if (typeof body.guest_email !== 'string' || !/^[^@\s]+@[^@\s]+$/.test(body.guest_email)) return j(400, { error: 'Bad request', code: 'INVALID_FIELD', field: 'guest_email' });
    const raw = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(raw).digest('hex');
    const nowMs = Date.now();
    const expiresAt = new Date(nowMs + TTL_DAYS * 86400000).toISOString();
    await dynamo.send(new PutItemCommand({ TableName: STATE_TABLE, ConditionExpression: 'attribute_not_exists(PK)', Item: marshall(T.stampTenant({
      PK: `SCORING_LINK#${hash}`, SK: 'META', token_hash: hash, interview_id: iv.interviewId, candidate_id: candidateId, guest_email: body.guest_email,
      expires_at: expiresAt, used_at: null, created_by: createdBy, created_at: new Date(nowMs).toISOString(), ttl: Math.floor(nowMs / 1000) + TTL_DAYS * 86400, view_expires_at: Math.floor(nowMs / 1000) + TTL_DAYS * 86400,
    }, tenantId)) }));
    console.info('Scoring link generated', { candidateId, interviewId: iv.interviewId, expiresAt });
    return j(201, { token: raw, expires_at: expiresAt });
  }

  if (!panelMemberId)    return badRequest('Missing required field: panelMemberId');
  if (!panelMemberEmail) return badRequest('Missing required field: panelMemberEmail');
  if (!panelMemberName)  return badRequest('Missing required field: panelMemberName');
  if (!panelMemberRole)  return badRequest('Missing required field: panelMemberRole');

  // ── Step 2: Confirm candidate SAGA exists ─────────────────────────────────
  try {
    const sagaResult = await dynamo.send(new GetItemCommand({
      TableName: STATE_TABLE,
      Key:       marshall({ PK: `CANDIDATE#${candidateId}`, SK: 'SAGA' }),
    }));
    if (!sagaResult.Item || !T.ownsRow(unmarshall(sagaResult.Item), tenantId)) {
      return T.notFound();
    }
  } catch (err) {
    console.error('Failed to read SAGA record', { candidateId, error: err.name });
    return serverError('Failed to validate candidate');
  }

  // NH-350 (D-350.1): the panel-member path makes no more links.
  return { statusCode: 410, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'OLD_ROUTE' }) };
};
