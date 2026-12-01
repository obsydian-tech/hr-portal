/**
 * REC-04: a role record, and the candidates of a role.
 *
 * The handler (lambda/manageRoles) has already run the REC-01 role check, requireTenant and requireModule. This file does the work:
 *   listRoles          GET  /v1/roles             a Recruiter: every role of the company; a manager: the roles they hire for
 *   getRole            GET  /v1/roles/{id}        one role, with its counts
 *   openRole           POST /v1/roles             a Recruiter opens a role (an Idempotency-Key is required)
 *   closeRole          POST /v1/roles/{id}/close  a Recruiter closes a role once no candidate is open
 *   changeRole         PATCH /v1/roles/{id}       a Recruiter changes an open role (REC-13)
 *   candidatesOfRole   GET  /v1/candidates?role_id=  (called by getCandidates) the role's candidates in the board's shape
 *
 * ctx = { tenantId, personId, event }. The company and the person come from the sign-in, never from a request value.
 * Another company's role answers 404, the same as one that does not exist. Nothing here calls a model.
 */
import { randomUUID } from 'node:crypto';
import { DynamoDBClient, GetItemCommand, PutItemCommand, UpdateItemCommand, QueryCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { json } from '../hr-group.mjs';
import { ownsRow, stampTenant, tenantKey } from '../tenant.mjs';
import { isRecruiter } from '../recruitment-access.mjs';
import { DEFAULTS, activeSettings } from '../recruitment-settings.mjs';
import { normaliseStage } from '../recruitment-stages.mjs';
import { activeDepartment, byName, departmentsOf } from '../departments.mjs';
import { hiringManagersOf } from '../hiring-managers.mjs';
import { rowsOfRole, listCandidates } from './candidate-list.mjs';
import { stageClock, thresholdsOf } from './stage-clock.mjs';

const db = new DynamoDBClient({});
const ROLES = () => process.env.ROLES_TABLE_NAME ?? 'talent-flow-roles';
const STATE = () => process.env.STATE_TABLE_NAME ?? 'talent-flow-state';
const IDEMPOTENCY = () => process.env.IDEMPOTENCY_TABLE_NAME ?? 'talent-flow-idempotency-keys';
const KEY_TTL_SECONDS = 48 * 60 * 60;

const OPEN_STAGES = ['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER'];
const LIMITS = { title: 120, criteria: 10, label: 60, panelMin: 1, panelMax: 12 };

const notFound = () => json(404, { error: 'Not found' });
const bad = (code, field) => json(400, { error: 'Bad request', code, ...(field ? { field } : {}) });
const badField = (field) => bad('INVALID_FIELD', field);

const roleKey = (tenantId, roleId) => ({ pk: `TENANT#${tenantId}`, sk: `ROLE#${roleId}` });
const isText = (v) => typeof v === 'string';
const filled = (v) => isText(v) && v.trim() !== '';

/** The stage code a stored candidate reads as (an old outcome is Not hired). */
const stageOf = (row) => normaliseStage(row) ?? 'APPLIED';

function countsOf(rows, thresholds, now = Date.now()) {
  const open = rows.filter((r) => OPEN_STAGES.includes(stageOf(r)));
  const sla = open.map((r) => stageClock(r, thresholds, now).sla_status);
  return {
    candidate_count: open.length,
    overdue_count: sla.filter((x) => x === 'OVERDUE').length,
    due_soon_count: sla.filter((x) => x === 'DUE_SOON').length,
  };
}

/** The department as the answer shows it: the current name of the stored id, or the stored text of an old role (no id). */
const shapeRole = (row, departments = []) => ({
  role_id: row.role_id, job_title: row.job_title, ...(row.department_id ? { department_id: row.department_id } : {}),
  department: (row.department_id && departments.find((d) => d.id === row.department_id)?.name) || row.department, level: row.level, hiring_manager_id: row.hiring_manager_id,
  criteria: row.criteria ?? [], panel_size: row.panel_size, status: row.status, opened_at: row.opened_at, opened_by: row.opened_by,
  ...(row.closed_at ? { closed_at: row.closed_at, closed_by: row.closed_by } : {}), legacy: row.legacy === true,
});

/** A role the caller may see: the company's, and (for a manager who is not a Recruiter) one they are the hiring manager of. */
async function loadRole(ctx, roleId) {
  if (!filled(roleId)) return null;
  const got = await db.send(new GetItemCommand({ TableName: ROLES(), Key: marshall(roleKey(ctx.tenantId, roleId)), ConsistentRead: true }));
  const row = got.Item ? unmarshall(got.Item) : null;
  if (!row || !ownsRow(row, ctx.tenantId) || row.role_id !== roleId) return null;
  if (!isRecruiter(ctx.event) && row.hiring_manager_id !== ctx.personId) return null;
  return row;
}

/** GET /v1/roles */
export async function listRoles(ctx, query = {}) {
  const status = query.status;
  if (status !== undefined && status !== 'OPEN' && status !== 'CLOSED') return badField('status');
  const rows = [];
  let start;
  do {
    const page = await db.send(new QueryCommand({
      TableName: ROLES(), KeyConditionExpression: 'pk = :pk AND begins_with(sk, :role)',
      ExpressionAttributeValues: marshall({ ':pk': `TENANT#${ctx.tenantId}`, ':role': 'ROLE#' }), ExclusiveStartKey: start,
    }));
    for (const item of page.Items ?? []) {
      const row = unmarshall(item);
      if (ownsRow(row, ctx.tenantId)) rows.push(row);
    }
    start = page.LastEvaluatedKey;
  } while (start);
  const mine = isRecruiter(ctx.event) ? rows : rows.filter((r) => r.hiring_manager_id === ctx.personId);
  const shown = mine.filter((r) => !status || r.status === status).sort((a, b) => String(b.opened_at).localeCompare(String(a.opened_at)));
  const { departments } = await departmentsOf(ctx.tenantId);
  const thresholds = shown.length ? await thresholdsOf(ctx.tenantId) : null;
  const now = Date.now();
  const roles = [];
  for (const r of shown) roles.push({ ...shapeRole(r, departments), ...countsOf(await rowsOfRole(ctx.tenantId, r.role_id), thresholds, now) });
  return json(200, { roles });
}

/** GET /v1/roles/{id} */
export async function getRole(ctx, roleId) {
  const row = await loadRole(ctx, roleId);
  if (!row) return notFound();
  const { departments } = await departmentsOf(ctx.tenantId);
  return json(200, { ...shapeRole(row, departments), ...countsOf(await rowsOfRole(ctx.tenantId, row.role_id), await thresholdsOf(ctx.tenantId)) });
}

// ---------------------------------------------------------------- open

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'criterion';

/** Criteria as sent (a list of { key, label } or of text) -> [{ key, label }], or null when not valid. */
function criteriaOf(value, defaults) {
  if (!Array.isArray(value) || value.length < 1 || value.length > LIMITS.criteria) return null;
  const out = [];
  for (const c of value) {
    let item;
    if (isText(c)) {
      const d = defaults.find((x) => x.key === c);
      item = d ? { key: d.key, label: d.label } : { key: slug(c), label: c.trim() };
      if (!d) { let k = item.key; let n = 2; while (out.some((x) => x.key === k)) k = `${item.key}-${n++}`; item.key = k; }
    } else if (c && typeof c === 'object' && !Array.isArray(c) && filled(c.key) && isText(c.label)) {
      item = { key: c.key, label: c.label.trim() };
    } else return null;
    if (!filled(item.label) || item.label.length > LIMITS.label) return null;
    if (out.some((x) => x.key === item.key)) return null;
    out.push(item);
  }
  return out;
}

/** GET /v1/roles/options: everything the Open a role page offers, built from the same rules openRole checks with. */
export async function roleOptions(ctx) {
  const [{ departments }, settings, managers] = await Promise.all([departmentsOf(ctx.tenantId), activeSettings(ctx.tenantId), hiringManagersOf(ctx.tenantId)]);
  const levels = [...(settings.SENIORITY_PROFILES?.levels ?? DEFAULTS.SENIORITY_PROFILES.levels)].sort((a, b) => a.order - b.order).map((l) => ({ key: l.key, label: l.label, order: l.order }));
  const criteria = (settings.SCORING_WEIGHTS?.defaultCriteria ?? DEFAULTS.SCORING_WEIGHTS.defaultCriteria).map((c) => ({ key: c.key, label: c.label }));
  return json(200, {
    departments: departments.filter((d) => d.status === 'ACTIVE').sort(byName).map((d) => ({ id: d.id, name: d.name })),
    levels, criteria,
    panel_size_by_level: settings.PANEL_CONFIG?.panelSize ?? DEFAULTS.PANEL_CONFIG.panelSize,
    screening: settings.STAGE_CONFIG?.screening ?? DEFAULTS.STAGE_CONFIG.screening,
    hiring_managers: managers,
  });
}

const keyOf = (ctx, clientKey) => tenantKey(ctx.tenantId, 'OPEN_ROLE', String(clientKey));
async function replayOf(key) {
  const got = await db.send(new GetItemCommand({ TableName: IDEMPOTENCY(), Key: marshall({ idempotencyKey: key }) }));
  const stored = got.Item ? unmarshall(got.Item) : null;
  return stored?.response ? JSON.parse(stored.response) : null;
}
async function remember(key, response) {
  await db.send(new PutItemCommand({
    TableName: IDEMPOTENCY(),
    Item: marshall({ idempotencyKey: key, response: JSON.stringify(response), expiresAt: Math.floor(Date.now() / 1000) + KEY_TTL_SECONDS }),
  }));
}

/** The six fields a role is opened or changed with. */
const FIELDS = ['job_title', 'department_id', 'level', 'criteria', 'panel_size', 'hiring_manager_id'];

/**
 * The one set of field checks openRole and changeRole share. `given` is the fields to check; `storedLevel` (change only) is the
 * role's level as stored: sending that same level is not a change and is not checked against the company's list.
 * Answers { refusal } or { values } (the values to store; a department id also stores its current name).
 */
async function checkFields(ctx, body, given, { settings, storedLevel } = {}) {
  const levels = (settings.SENIORITY_PROFILES?.levels ?? DEFAULTS.SENIORITY_PROFILES.levels).map((l) => l.key);
  const defaults = (settings.SCORING_WEIGHTS?.defaultCriteria ?? DEFAULTS.SCORING_WEIGHTS.defaultCriteria).map((c) => ({ key: c.key, label: c.label }));
  const { job_title: title, department_id: departmentId, level, criteria, panel_size: panel, hiring_manager_id: hm } = body;
  const values = {};
  if (given.has('job_title')) {
    if (!filled(title) || title.trim().length > LIMITS.title) return { refusal: badField('job_title') };
    values.job_title = title.trim();
  }
  if (given.has('department_id')) {
    const department = await activeDepartment(ctx.tenantId, departmentId);
    if (!department) return { refusal: bad('INVALID_DEPARTMENT') };
    values.department_id = department.id;
    values.department = department.name;
  }
  if (given.has('level')) {
    const unchanged = storedLevel !== undefined && level === storedLevel;
    if (!unchanged && (!isText(level) || !levels.includes(level))) return { refusal: badField('level') };
    values.level = level;
  }
  if (given.has('criteria')) {
    const crit = criteriaOf(criteria, defaults);
    if (!crit) return { refusal: badField('criteria') };
    values.criteria = crit;
  }
  if (given.has('panel_size')) {
    if (!(Number.isInteger(panel) && panel >= LIMITS.panelMin && panel <= LIMITS.panelMax)) return { refusal: badField('panel_size') };
    values.panel_size = panel;
  }
  if (given.has('hiring_manager_id')) {
    if (!isText(hm) || !(await hiringManagersOf(ctx.tenantId)).some((m) => m.id === hm)) return { refusal: bad('INVALID_HIRING_MANAGER') };
    values.hiring_manager_id = hm;
  }
  return { values };
}

/** POST /v1/roles. body is the parsed body, or undefined when it was not JSON. */
export async function openRole(ctx, { body, idempotencyKey }) {
  if (!filled(idempotencyKey)) return bad('IDEMPOTENCY_KEY_REQUIRED');
  if (!body || typeof body !== 'object' || Array.isArray(body)) return bad('INVALID_BODY');
  const key = keyOf(ctx, idempotencyKey);
  const replay = await replayOf(key);
  if (replay) return replay;

  const settings = await activeSettings(ctx.tenantId);
  const defaults = (settings.SCORING_WEIGHTS?.defaultCriteria ?? DEFAULTS.SCORING_WEIGHTS.defaultCriteria).map((c) => ({ key: c.key, label: c.label }));
  const panelOf = settings.PANEL_CONFIG?.panelSize ?? DEFAULTS.PANEL_CONFIG.panelSize;
  const given = new Set(['job_title', 'department_id', 'level', 'hiring_manager_id']);
  if (body.criteria !== undefined) given.add('criteria');
  if (body.panel_size !== undefined) given.add('panel_size');
  const { refusal, values } = await checkFields(ctx, body, given, { settings });
  if (refusal) return refusal;
  const { level } = values;

  const roleId = `role-${randomUUID()}`;
  const row = stampTenant({
    ...roleKey(ctx.tenantId, roleId), role_id: roleId, job_title: values.job_title, department_id: values.department_id, department: values.department, level, hiring_manager_id: values.hiring_manager_id,
    criteria: values.criteria ?? defaults, panel_size: values.panel_size ?? panelOf[level] ?? DEFAULTS.PANEL_CONFIG.panelSize[level], status: 'OPEN',
    opened_at: new Date().toISOString(), opened_by: ctx.personId, legacy: false,
  }, ctx.tenantId);
  await db.send(new PutItemCommand({ TableName: ROLES(), Item: marshall(row), ConditionExpression: 'attribute_not_exists(pk)' }));
  const answer = json(201, { ...shapeRole(row), candidate_count: 0, overdue_count: 0, due_soon_count: 0 });
  await remember(key, answer);
  return answer;
}

/** PATCH /v1/roles/{id} (REC-13). body is the parsed body, or undefined when it was not JSON. Writes the role row only. */
export async function changeRole(ctx, roleId, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return bad('INVALID_BODY');
  for (const k of Object.keys(body)) if (!FIELDS.includes(k)) return badField(k);
  const given = new Set(Object.keys(body));
  if (!given.size) return bad('INVALID_BODY');
  // The role is read first (the caller's own company key) so a resent stored level is known; the 404 comes after the 400s.
  const row = await loadRole(ctx, roleId);
  const settings = await activeSettings(ctx.tenantId);
  const { refusal, values } = await checkFields(ctx, body, given, { settings, storedLevel: row?.level });
  if (refusal) return refusal;
  if (!row) return notFound();
  if (row.status !== 'OPEN') return json(409, { error: 'Conflict', code: 'ROLE_CLOSED' });
  if (values.level === row.level) delete values.level;
  if (values.level !== undefined && (await rowsOfRole(ctx.tenantId, row.role_id)).length > 0) return json(409, { error: 'Conflict', code: 'LEVEL_LOCKED' });

  const set = { ...values, updated_at: new Date().toISOString(), updated_by: ctx.personId };
  const names = { '#s': 'status' };
  const vals = { ':t': ctx.tenantId, ':open': 'OPEN' };
  const parts = Object.entries(set).map(([k, v], i) => { names[`#f${i}`] = k; vals[`:v${i}`] = v; return `#f${i} = :v${i}`; });
  try {
    await db.send(new UpdateItemCommand({
      TableName: ROLES(), Key: marshall(roleKey(ctx.tenantId, row.role_id)),
      UpdateExpression: `SET ${parts.join(', ')}`, ConditionExpression: 'tenant_id = :t AND #s = :open',
      ExpressionAttributeNames: names, ExpressionAttributeValues: marshall(vals),
    }));
  } catch (e) {
    if (e.name !== 'ConditionalCheckFailedException') throw e;
    return json(409, { error: 'Conflict', code: 'ROLE_CLOSED' });
  }
  const { departments } = await departmentsOf(ctx.tenantId);
  const now = { ...row, ...set };
  return json(200, { ...shapeRole(now, departments), ...countsOf(await rowsOfRole(ctx.tenantId, row.role_id), await thresholdsOf(ctx.tenantId)) });
}

/** POST /v1/roles/{id}/close */
export async function closeRole(ctx, roleId) {
  const row = await loadRole(ctx, roleId);
  if (!row) return notFound();
  if (row.status === 'CLOSED') return json(200, shapeRole(row));
  const open = countsOf(await rowsOfRole(ctx.tenantId, row.role_id)).candidate_count;
  if (open > 0) return json(409, { error: 'Conflict', code: 'OPEN_CANDIDATES', open_candidates: open });
  const at = new Date().toISOString();
  try {
    await db.send(new UpdateItemCommand({
      TableName: ROLES(), Key: marshall(roleKey(ctx.tenantId, row.role_id)),
      UpdateExpression: 'SET #s = :closed, closed_at = :at, closed_by = :by',
      ConditionExpression: 'tenant_id = :t AND #s = :open',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: marshall({ ':closed': 'CLOSED', ':open': 'OPEN', ':at': at, ':by': ctx.personId, ':t': ctx.tenantId }),
    }));
  } catch (e) {
    if (e.name !== 'ConditionalCheckFailedException') throw e;
    const now = await loadRole(ctx, roleId);
    return now ? json(200, shapeRole(now)) : notFound();
  }
  return json(200, shapeRole({ ...row, status: 'CLOSED', closed_at: at, closed_by: ctx.personId }));
}

// ---------------------------------------------------------------- the candidates of a role

/** GET /v1/candidates?role_id= : the one list (REC-15). */
export const candidatesOfRole = (ctx, query = {}) => listCandidates(ctx, query);
