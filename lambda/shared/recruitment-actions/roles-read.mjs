/**
 * REC-04 / REC-10: the read side of a role, in a file of its own so a caller that only reads roles (Ask Batsi's list_roles) does not
 * import the Cognito hiring-manager lookup that open and change use. Moved out of roles.mjs with no change in behaviour; roles.mjs
 * imports these back and re-exports listRoles.
 */
import { DynamoDBClient, QueryCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { json } from '../hr-group.mjs';
import { ownsRow } from '../tenant.mjs';
import { isRecruiter } from '../recruitment-access.mjs';
import { normaliseStage } from '../recruitment-stages.mjs';
import { departmentsOf } from '../departments.mjs';
import { rowsOfRole } from './candidate-list.mjs';
import { stageClock, thresholdsOf } from './stage-clock.mjs';

const db = new DynamoDBClient({});
const ROLES = () => process.env.ROLES_TABLE_NAME ?? 'talent-flow-roles';
const OPEN_STAGES = ['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER'];

export const notFound = () => json(404, { error: 'Not found' });
export const bad = (code, field) => json(400, { error: 'Bad request', code, ...(field ? { field } : {}) });
export const badField = (field) => bad('INVALID_FIELD', field);

export const roleKey = (tenantId, roleId) => ({ pk: `TENANT#${tenantId}`, sk: `ROLE#${roleId}` });
export const isText = (v) => typeof v === 'string';
export const filled = (v) => isText(v) && v.trim() !== '';

/** The stage code a stored candidate reads as (an old outcome is Not hired). */
export const stageOf = (row) => normaliseStage(row) ?? 'APPLIED';

export function countsOf(rows, thresholds, now = Date.now()) {
  const open = rows.filter((r) => OPEN_STAGES.includes(stageOf(r)));
  const sla = open.map((r) => stageClock(r, thresholds, now).sla_status);
  return {
    candidate_count: open.length,
    overdue_count: sla.filter((x) => x === 'OVERDUE').length,
    due_soon_count: sla.filter((x) => x === 'DUE_SOON').length,
  };
}

/** The department as the answer shows it: the current name of the stored id, or the stored text of an old role (no id). */
export const shapeRole = (row, departments = []) => ({
  role_id: row.role_id, job_title: row.job_title, ...(row.department_id ? { department_id: row.department_id } : {}),
  department: (row.department_id && departments.find((d) => d.id === row.department_id)?.name) || row.department, level: row.level, hiring_manager_id: row.hiring_manager_id,
  criteria: row.criteria ?? [], panel_size: row.panel_size, status: row.status, opened_at: row.opened_at, opened_by: row.opened_by,
  ...(row.closed_at ? { closed_at: row.closed_at, closed_by: row.closed_by } : {}), legacy: row.legacy === true,
});

/** Every role row of the company. */
export async function roleRows(tenantId) {
  const rows = [];
  let start;
  do {
    const page = await db.send(new QueryCommand({
      TableName: ROLES(), KeyConditionExpression: 'pk = :pk AND begins_with(sk, :role)',
      ExpressionAttributeValues: marshall({ ':pk': `TENANT#${tenantId}`, ':role': 'ROLE#' }), ExclusiveStartKey: start,
    }));
    for (const item of page.Items ?? []) {
      const row = unmarshall(item);
      if (ownsRow(row, tenantId)) rows.push(row);
    }
    start = page.LastEvaluatedKey;
  } while (start);
  return rows;
}

/** GET /v1/roles */
export async function listRoles(ctx, query = {}) {
  const status = query.status;
  if (status !== undefined && status !== 'OPEN' && status !== 'CLOSED') return badField('status');
  const rows = await roleRows(ctx.tenantId);
  const mine = isRecruiter(ctx.event) ? rows : rows.filter((r) => r.hiring_manager_id === ctx.personId);
  const shown = mine.filter((r) => !status || r.status === status).sort((a, b) => String(b.opened_at).localeCompare(String(a.opened_at)));
  const { departments } = await departmentsOf(ctx.tenantId);
  const thresholds = shown.length ? await thresholdsOf(ctx.tenantId) : null;
  const now = Date.now();
  // One read per role, eight at a time (in order): a company with hundreds of roles took 6 s when each read waited for the last.
  const roles = [];
  for (let i = 0; i < shown.length; i += 8) {
    const group = shown.slice(i, i + 8);
    const counted = await Promise.all(group.map((r) => rowsOfRole(ctx.tenantId, r.role_id)));
    group.forEach((r, j) => roles.push({ ...shapeRole(r, departments), ...countsOf(counted[j], thresholds, now) }));
  }
  return json(200, { roles });
}

