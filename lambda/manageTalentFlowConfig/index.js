'use strict';

/**
 * lambda/manageTalentFlowConfig/index.js
 *
 * Trigger: HTTP API V2 — POST/PUT/GET /config
 *   (wired in TF-010, protected by Cognito JWT authorizer)
 *
 * Operations:
 *   GET  /config?configType=SCORING_WEIGHTS[&active=true]
 *        → list all versions for a configType, or active-only when ?active=true
 *
 *   POST /config   (admin only)
 *        body: { configType, data }
 *        → create version 1 of a new configType
 *        → 409 if an active version already exists (use PUT to update)
 *
 *   PUT  /config   (admin only)
 *        body: { configType, data }
 *        → write new version N+1 (isActive=true, GSI1 keys set)
 *        → deactivate version N (isActive=false, GSI1 keys removed; it is kept for good, with no expiry)
 *        → if no active version exists yet, creates v1 (upsert) and returns 200
 *
 * Admin guard (Epic 2 invariant #4):
 *   event.requestContext.authorizer.jwt.claims['custom:isAdmin'] MUST equal 'true'
 *   for POST and PUT. GET is read-only, no admin guard.
 *
 * TTL invariant (Epic 2 invariant #7):
 *   NEVER delete old config versions, and never give them an expiry (NH-250).
 *   In-flight candidates locked to old versions must still be able to read them.
 *
 * Env vars:
 *   CONFIG_TABLE_NAME — talent-flow-config
 */

const { isIdToken } = require('../shared/id-token');
const { rolesHelper } = require('../shared/tf-roles.js');
const { tenantHelper } = require('../shared/tf-tenant.js');
const { DynamoDBClient, QueryCommand, TransactWriteItemsCommand } = require('@aws-sdk/client-dynamodb');
const { marshall, unmarshall } = require('@aws-sdk/util-dynamodb');

const client = new DynamoDBClient({});
const TABLE = process.env.CONFIG_TABLE_NAME;

// ── Helpers ───────────────────────────────────────────────────────────────────

function respond(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  };
}

async function isAdmin(event) {
  return (await rolesHelper()).holds(event, { roles: ['admin'] });
}

/**
 * Query active version for a configType via GSI1-active-configs.
 * Returns the full unmarshalled item or null.
 */
async function getActiveItem(tenantId, configType) {
  const result = await client.send(new QueryCommand({
    TableName: TABLE,
    IndexName: 'GSI1-active-configs',
    KeyConditionExpression: 'GSI1PK = :pk AND GSI1SK = :sk',
    ExpressionAttributeValues: marshall({
      ':pk': `TENANT#${tenantId}#ACTIVE`,
      ':sk': `CONFIG#${configType}`
    }),
    Limit: 1
  }));
  return result.Items?.length ? unmarshall(result.Items[0]) : null;
}

/**
 * Query ALL versions for a configType (audit trail).
 * Returns array of unmarshalled items ordered by SK (version ascending).
 */
async function getAllVersions(tenantId, configType) {
  const result = await client.send(new QueryCommand({
    TableName: TABLE,
    KeyConditionExpression: 'PK = :pk AND begins_with(SK, :skPrefix)',
    ExpressionAttributeValues: marshall({
      ':pk': `TENANT#${tenantId}`,
      ':skPrefix': `CONFIG#${configType}#v`
    })
  }));
  return (result.Items || []).map(item => unmarshall(item));
}

// REC-12: shape check (lambda/shared/recruitment-settings.mjs) and the audit row of every save.
// NH-253: a size limit for every save (before any read), a levels change re-checks the per-level settings, and one log line per refusal.
const MAX_SETTING_BYTES = 100000;
const PER_LEVEL_TYPES = ['INTERVIEW_TYPES', 'PANEL_CONFIG', 'REJECTION_RULES', 'SLA_THRESHOLDS'];
function refused(configType, check) {
  const name = typeof configType === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(configType) ? configType : 'INVALID_NAME';
  console.info(`CONFIG_INVALID configType=${name} check=${check}`);
  return true;
}
// NH-254: a save whose address (/v1/config/{id}) names another setting than its body is refused before any read; the id is never logged.
function wrongAddress(event, configType) {
  const p = event.pathParameters;
  if (!p || typeof p !== 'object' || !Object.prototype.hasOwnProperty.call(p, 'id')) return false;
  return p.id !== configType && refused(configType, 'ADDRESS');
}
async function invalidSetting(tenantId, configType, data) {
  const S = await import('../shared/recruitment-settings.mjs');
  if (Buffer.byteLength(JSON.stringify(data) ?? '', 'utf8') > MAX_SETTING_BYTES) return refused(configType, 'SIZE');
  if (typeof configType !== 'string' || !/^[A-Za-z0-9_]{1,64}$/.test(configType)) return refused(configType, 'SHAPE');
  if (!S.isCovered(configType)) return false;
  const ctx = {};
  if (configType !== 'SENIORITY_PROFILES') {
    const profiles = await getActiveItem(tenantId, 'SENIORITY_PROFILES');
    const levels = profiles?.data?.levels?.map((l) => l.key);
    if (levels) ctx.levels = levels;
  }
  if (!S.validate(configType, data, ctx)) return refused(configType, 'SHAPE');
  if (configType !== 'SENIORITY_PROFILES') return false;
  // A levels change: the four per-level settings that fit today's levels must still fit the new ones (the defaults when none is saved).
  const profiles = await getActiveItem(tenantId, 'SENIORITY_PROFILES');
  const before = profiles?.data?.levels?.map((l) => l.key) ?? S.DEFAULTS.SENIORITY_PROFILES.levels.map((l) => l.key);
  const after = data.levels.map((l) => l.key);
  if (before.length === after.length && after.every((k) => before.includes(k))) return false;
  for (const type of PER_LEVEL_TYPES) {
    const item = await getActiveItem(tenantId, type);
    if (item && S.validate(type, item.data, { levels: before }) && !S.validate(type, item.data, { levels: after })) return refused(configType, 'LEVELS');
  }
  return false;
}
/** REC-17 rule 7: the answer names the field when a gone-quiet setting is out of range. */
// REC-03.3: a saved SLA_THRESHOLDS never stores an old stage name; the code the person typed wins.
async function folded(configType, data) {
  if (configType !== 'SLA_THRESHOLDS') return data;
  const S = await import('../shared/recruitment-settings.mjs');
  return S.foldStageLimits(data, 'save');
}

async function badBody(configType, data) {
  const S = await import('../shared/recruitment-settings.mjs');
  const field = configType === 'SLA_THRESHOLDS' ? S.badQuietField(data) : undefined;
  return { error: 'Bad request', code: 'INVALID_SETTING', ...(field ? { field } : {}) };
}
// NH-249: the audit row of a save, built here and written inside the save's one transaction.
function auditPut(T, event, tenantId, configType, from, to, now) {
  return { Put: {
    TableName: TABLE,
    Item: marshall(T.stampTenant({
      PK: `TENANT#${tenantId}`, SK: `AUDIT#${configType}#${now}#v${to}`, type: configType, from_version: from, to_version: to, by: T.userIdOf(event) || 'unknown', at: now,
    }, tenantId)),
    ConditionExpression: 'attribute_not_exists(PK)',
  } };
}
function versionPut(tenantId, configType, version, data, now) {
  return { Put: {
    TableName: TABLE,
    Item: marshall({
      PK: `TENANT#${tenantId}`,
      SK: `CONFIG#${configType}#v${version}`,
      GSI1PK: `TENANT#${tenantId}#ACTIVE`,
      GSI1SK: `CONFIG#${configType}`,
      tenant_id: tenantId,
      configType,
      version,
      isActive: true,
      data,
      createdAt: now,
    }),
    ConditionExpression: 'attribute_not_exists(PK)',
  } };
}
// NH-249 rule 3: a cancelled transaction is a lost race only when a reason is a failed condition or a clash.
function lostRace(err) {
  return err?.name === 'TransactionCanceledException'
    && (err.CancellationReasons || []).some((r) => r && (r.Code === 'ConditionalCheckFailed' || r.Code === 'TransactionConflict'));
}

// ── Handlers ──────────────────────────────────────────────────────────────────

// TEN-03: the company is the sign-in's. tenantId in the query or body is not read.
async function companyOf(event) {
  const T = await tenantHelper();
  const t = T.requireTenant(event);
  if (t.refusal) return { T, ...t };
  // MOD-01: Recruitment must be on for the company (after the company check, before any other AWS call).
  const { requireModule } = await import('../shared/modules.mjs');
  const moduleOff = await requireModule(event, 'recruitment');
  return moduleOff ? { T, refusal: moduleOff } : { T, ...t };
}

async function handleGet(event) {
  // REC-01: Recruitment settings are read by a Recruiter or an admin. The role answer comes first, before any AWS call.
  // (Saving, below, stays admin only through isAdmin.)
  const RA = await import('../shared/recruitment-access.mjs');
  const notAllowed = RA.requireRecruiterOrAdmin(event);
  if (notAllowed) return notAllowed;
  const { tenantId, refusal } = await companyOf(event);
  if (refusal) return refusal;
  const qs = event.queryStringParameters || {};
  const configType = qs.configType;
  const activeOnly = qs.active === 'true';

  if (!configType) {
    return respond(400, { error: 'configType query parameter is required' });
  }

  if (activeOnly) {
    const item = await getActiveItem(tenantId, configType);
    // NH-232 G-14: the Standard pack of a covered type rides along as `defaults`.
    const S = await import('../shared/recruitment-settings.mjs');
    const pack = S.isCovered(configType) ? { defaults: S.DEFAULTS[configType] } : {};
    // Return empty config (200) instead of 404 — the admin UI treats missing config as
    // "not yet configured" and shows an empty state, not an error.
    if (!item) return respond(200, {
      configType,
      version: null,
      isActive: false,
      data: {},
      createdAt: null,
      updatedAt: null,
      ...pack,
    });
    return respond(200, { ...item, ...pack });
  }

  const items = await getAllVersions(tenantId, configType);
  return respond(200, { items, count: items.length });
}

async function handlePost(event) {
  if (!(await isAdmin(event))) {
    return respond(403, { error: 'Forbidden' });
  }

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return respond(400, { error: 'Invalid JSON body' });
  }

  const { configType, data: sent } = body;
  const { T, tenantId, refusal } = await companyOf(event);
  if (refusal) return refusal;

  if (!configType || sent === undefined) {
    return respond(400, { error: 'configType and data are required' });
  }
  if (wrongAddress(event, configType)) return respond(400, { error: 'Bad request', code: 'INVALID_FIELD', field: 'id' });

  if (await invalidSetting(tenantId, configType, sent)) return respond(400, await badBody(configType, sent));
  const data = await folded(configType, sent);

  // Guard: reject if an active version already exists — use PUT to update
  const existing = await getActiveItem(tenantId, configType);
  if (existing) {
    return respond(409, {
      error: `Config already exists for configType=${configType} at version ${existing.version}. Use PUT to create a new version.`
    });
  }

  const now = new Date().toISOString();
  const version = 1;

  try {
    await client.send(new TransactWriteItemsCommand({ TransactItems: [
      versionPut(tenantId, configType, version, data, now),
      auditPut(T, event, tenantId, configType, 0, version, now),
    ] }));
  } catch (err) {
    if (!lostRace(err)) throw err;
    console.info(`CONFIG_SAVE_STALE configType=${configType} expected=0`);
    return respond(409, { error: 'Conflict', code: 'STALE_VERSION' });
  }
  console.info(`CONFIG_CREATED configType=${configType} version=${version}`);
  return respond(201, { configType, version });
}

async function handlePut(event) {
  if (!(await isAdmin(event))) {
    return respond(403, { error: 'Forbidden' });
  }

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return respond(400, { error: 'Invalid JSON body' });
  }

  const { configType, data: sent } = body;
  const { T, tenantId, refusal } = await companyOf(event);
  if (refusal) return refusal;

  if (!configType || sent === undefined) {
    return respond(400, { error: 'configType and data are required' });
  }
  if (wrongAddress(event, configType)) return respond(400, { error: 'Bad request', code: 'INVALID_FIELD', field: 'id' });

  if (await invalidSetting(tenantId, configType, sent)) return respond(400, await badBody(configType, sent));
  const data = await folded(configType, sent);

  // NH-249: the version the Admin saw is required; the transaction's conditions decide, not the index.
  const expected = body.expected_version;
  if (typeof expected !== 'number' || !Number.isInteger(expected) || expected < 0) {
    return respond(400, { error: 'Bad request', code: 'INVALID_FIELD', field: 'expected_version' });
  }
  const oldVersion = expected;
  const newVersion = oldVersion + 1;
  const now = new Date().toISOString();
  const items = [versionPut(tenantId, configType, newVersion, data, now)];
  if (oldVersion >= 1) {
    // NEVER delete: in-flight candidates may still reference this version.
    items.push({ Update: {
      TableName: TABLE,
      Key: marshall({ PK: `TENANT#${tenantId}`, SK: `CONFIG#${configType}#v${oldVersion}` }),
      UpdateExpression: 'SET isActive = :off REMOVE GSI1PK, GSI1SK',
      ConditionExpression: 'isActive = :on',
      ExpressionAttributeValues: marshall({ ':off': false, ':on': true }),
    } });
  }
  items.push(auditPut(T, event, tenantId, configType, oldVersion, newVersion, now));
  try {
    await client.send(new TransactWriteItemsCommand({ TransactItems: items }));
  } catch (err) {
    if (!lostRace(err)) throw err;
    console.info(`CONFIG_SAVE_STALE configType=${configType} expected=${expected}`);
    return respond(409, { error: 'Conflict', code: 'STALE_VERSION' });
  }
  if (oldVersion === 0) {
    console.info(`CONFIG_CREATED_VIA_PUT configType=${configType} version=1`);
    return respond(200, { configType, version: 1, data, updatedAt: now });
  }
  console.info(`CONFIG_VERSION_PUBLISHED configType=${configType} oldVersion=${oldVersion} newVersion=${newVersion}`);
  return respond(200, { configType, version: newVersion, previousVersion: oldVersion });
}

// ── Main handler ──────────────────────────────────────────────────────────────

exports.handler = async (event) => {
  if (!isIdToken(event?.requestContext?.authorizer?.jwt?.claims ?? {})) return respond(403, {"error": "Forbidden: custom:isAdmin claim required"});
  const method = event?.requestContext?.http?.method?.toUpperCase();

  try {
    switch (method) {
      case 'GET':  return await handleGet(event);
      case 'POST': return await handlePost(event);
      case 'PUT':  return await handlePut(event);
      default:
        return respond(405, { error: `Method ${method} not allowed` });
    }
  } catch (err) {
    console.error('manageTalentFlowConfig unhandled error:', err.message, err.stack);
    return respond(500, { error: 'Internal server error' });
  }
};
