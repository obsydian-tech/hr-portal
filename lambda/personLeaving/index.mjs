/**
 * NH-376 (ER-12) step A: leaving and rehire. One Lambda, three routes, HR only, the company from the token only:
 *   POST /v1/people/{id}/notice            record notice (Active -> On notice) or change it (On notice stays)
 *   POST /v1/people/{id}/notice/withdraw   withdraw notice (On notice -> Active)
 *   POST /v1/people/{id}/rehire            rehire a Left person (a new employment, New employee again)
 * Never on your own record. Each write is one transaction guarded by the record's version. The person moves to Left the night AFTER the
 * last working day (peopleDaily, unchanged), and personLeftSignIn then switches the sign-in off. Never a delete, never a pool write.
 */
import { randomUUID } from 'node:crypto';
import { DynamoDBClient, GetItemCommand, QueryCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { CognitoIdentityProviderClient, AdminGetUserCommand, AdminListGroupsForUserCommand } from '@aws-sdk/client-cognito-identity-provider';
import { hrOnly } from '../shared/hr-group.mjs';
import { grantOfNames, rolesOf } from '../shared/roles.mjs';
import { ownsRow, requireTenant } from '../shared/tenant.mjs';
import { refuseWhilePaused } from '../shared/paused.mjs';
import { LEAVE_REASONS, noticeCommand, personKey, rehireCommand, withdrawNoticeCommand } from '../shared/people-items.mjs';
import { managerCheck } from '../shared/people-manager.mjs';
import { displayName, isRealDate, sastToday, shiftDate } from '../shared/people-values.mjs';

const ddb = new DynamoDBClient({});
/** The one write of every route: a guarded transaction built by people-items.mjs. */
const save = (cmd) => ddb.send(new TransactWriteItemsCommand(cmd));
const cognito = new CognitoIdentityProviderClient({});
const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
const json = (statusCode, body) => ({ statusCode, headers: HEADERS, body: JSON.stringify(body) });
const log = (message, extra = {}) => console.log(JSON.stringify({ level: 'INFO', message, ...extra }));
const bad = (field) => json(400, { error: 'BAD_VALUE', field });
const unknown = () => json(400, { error: 'Unknown field' });
const text = (v, max) => (typeof v === 'string' && !/[\u0000-\u001f\u007f]/.test(v) && v.trim().length >= 1 && v.trim().length <= max ? v.trim() : undefined);
const dayAfter = (day) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const seqOf = (sk) => Number(String(sk).split('#')[2] ?? 1);
const JOB_KEYS = ['job_title', 'department', 'manager_id', 'location', 'work_type'];
const ROUTES = {
  'POST /v1/people/{id}/notice': { keys: ['expected_version', 'reason', 'last_day'], word: 'notice' },
  'POST /v1/people/{id}/notice/withdraw': { keys: ['expected_version'], word: 'withdraw' },
  'POST /v1/people/{id}/rehire': { keys: ['expected_version', 'start_date', 'same_person', 'job'], word: 'rehire' },
};

/** The body, or a refusal: not JSON or an unknown key is "Unknown field"; a missing key is BAD_VALUE with its name. */
function bodyOf(event, keys) {
  let body;
  try { body = JSON.parse(event.body ?? ''); } catch { return { refusal: unknown() }; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { refusal: unknown() };
  if (Object.keys(body).some((k) => !keys.includes(k))) return { refusal: unknown() };
  if (!Number.isInteger(body.expected_version) || body.expected_version < 1) return { refusal: bad('expected_version') };
  return { body };
}

/** D-376.5a: true when the person's sign-in gives the Administrator role (new or old group names). Throws on a read error. */
async function isAdministrator(profile) {
  const pool = process.env.COGNITO_POOL_ID;
  let sub = typeof profile.user_sub === 'string' && profile.user_sub !== '' ? profile.user_sub : undefined;
  if (!sub) {
    const mail = String(profile.work_email ?? '').trim();
    if (!mail) return false;
    try {
      const got = await cognito.send(new AdminGetUserCommand({ UserPoolId: pool, Username: mail }));
      sub = (got.UserAttributes ?? []).find((a) => a.Name === 'sub')?.Value ?? got.Username;
    } catch (e) { if (e?.name === 'UserNotFoundException') return false; throw e; }
  }
  let groups;
  try {
    groups = (await cognito.send(new AdminListGroupsForUserCommand({ UserPoolId: pool, Username: sub }))).Groups ?? [];
  } catch (e) { if (e?.name === 'UserNotFoundException') return false; throw e; }
  return grantOfNames(groups.map((g) => g.GroupName)).roles.includes('admin');
}

export const handler = async (event) => {
  if (hrOnly(event, 'Only HR can change a record')) return json(403, { error: 'Only HR can change a record' });
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return refusal;
  const paused = refuseWhilePaused(event);
  if (paused) return paused;
  const route = ROUTES[event.routeKey ?? event.requestContext?.routeKey];
  if (!route) return json(404, { error: 'Not found' });
  const claims = event.requestContext.authorizer.jwt.claims;
  const id = event.pathParameters?.id;
  if (typeof id !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(id)) return json(400, { error: 'BAD_ID' });
  const { body, refusal: badBody } = bodyOf(event, route.keys);
  if (badBody) return badBody;

  // Checks of the body that need no read.
  let job;
  if (route.word === 'notice') {
    if (!LEAVE_REASONS.includes(body.reason)) return bad('reason');
    if (!isRealDate(body.last_day)) return bad('last_day');
  } else if (route.word === 'rehire') {
    if (body.same_person !== true) return bad('same_person');
    if (!isRealDate(body.start_date)) return bad('start_date');
    const given = body.job;
    if (!given || typeof given !== 'object' || Array.isArray(given)) return bad('job');
    if (Object.keys(given).some((k) => !JOB_KEYS.includes(k))) return unknown();
    job = {};
    for (const k of Object.keys(given)) {
      if (given[k] === null && k !== 'job_title') continue;
      const t = text(given[k], k === 'work_type' ? 60 : k === 'manager_id' ? 64 : 120);
      if (t === undefined || (k === 'manager_id' && !/^[A-Za-z0-9-]{1,64}$/.test(t))) return bad(k);
      job[k] = t;
    }
    if (!job.job_title) return bad('job_title');
  }

  const table = process.env.CORE_PEOPLE_TABLE;
  const pk = personKey(tenantId, id);
  try {
    const got = await ddb.send(new GetItemCommand({ TableName: table, Key: { pk: { S: pk }, sk: { S: 'PROFILE' } }, ConsistentRead: true }));
    if (!got.Item || got.Item.tenant_id?.S !== tenantId) return json(404, { error: 'Not found' });
    const profile = unmarshall(got.Item);
    const mail = String(claims.email ?? '').trim().toLowerCase();
    const verified = claims.email_verified === true || String(claims.email_verified ?? '').toLowerCase() === 'true';
    const mine = (typeof profile.user_sub === 'string' && profile.user_sub !== '' && profile.user_sub === claims.sub)
      || (verified && mail !== '' && String(profile.work_email ?? '').trim().toLowerCase() === mail);
    if (mine) return json(403, { error: 'OWN_RECORD' });
    const owner = rolesOf(event).roles.includes('admin');
    const today = sastToday();
    const name = [claims.given_name, claims.family_name].filter(Boolean).join(' ').trim() || claims.email;
    const input = { tenant_id: tenantId, person_id: id, origin: 'hr', changed_by: claims.sub, changed_at: new Date().toISOString() };
    const line = (field, o) => ({ hist_id: randomUUID(), field, ...o, changed_by_name: name });
    const empOf = async () => {
      const sk = String(profile.open_employment ?? '');
      if (!/^EMP#\d{4}-\d{2}-\d{2}$/.test(sk)) return undefined;
      const e = await ddb.send(new GetItemCommand({ TableName: table, Key: { pk: { S: pk }, sk: { S: sk } }, ConsistentRead: true }));
      return e.Item && e.Item.tenant_id?.S === tenantId ? unmarshall(e.Item) : undefined;
    };

    if (route.word === 'notice') {
      if (profile.status !== 'ACTIVE' && profile.status !== 'ON_NOTICE') return json(409, { error: 'WRONG_STATUS', status: profile.status });
      const emp = await empOf();
      if (!emp) { log('PERSON_NO_EMPLOYMENT', { tenant_id: tenantId, person_id: id }); return json(409, { error: 'NO_EMPLOYMENT' }); }
      const day = body.last_day;
      if (day > shiftDate(today, { years: 1 })) return json(400, { error: 'TOO_FAR' });
      if (day < emp.start_date) return json(400, { error: 'BEFORE_START' });
      if (day < shiftDate(today, { months: -3 }) && !owner) return json(403, { error: 'NEEDS_OWNER' });
      const change = profile.status === 'ON_NOTICE';
      let history;
      if (change) {
        history = [];
        if (emp.end_date !== day) history.push(line('last_day', { ...(emp.end_date ? { old: emp.end_date } : {}), new: day }));
        if (emp.leave_reason !== body.reason) history.push(line('leave_reason', { ...(emp.leave_reason ? { old: emp.leave_reason } : {}), new: body.reason }));
        if (!history.length) return json(400, { error: 'NOTHING_CHANGED' });
      } else {
        if (!owner && await isAdministrator(profile)) return json(403, { error: 'NEEDS_OWNER' });
        history = [line('status', { old: 'ACTIVE', new: 'ON_NOTICE' }), line('last_day', { new: day }), line('leave_reason', { new: body.reason })];
      }
      await save(noticeCommand(table, input, {
        expected_version: body.expected_version, emp_sk: emp.sk, start_date: emp.start_date, last_day: day, reason: body.reason,
        change: change ? { old_last_day: emp.end_date, old_due_at: emp.due_at } : undefined, first_name: profile.first_name, last_name: profile.last_name, history,
      }));
      log(change ? 'PERSON_NOTICE_CHANGED' : 'PERSON_NOTICE_RECORDED', { tenant_id: tenantId, person_id: id, reason: body.reason, lines: history.length });
      return json(200, { version: body.expected_version + 1, status: 'ON_NOTICE', last_day: day, leaves_on: dayAfter(day) });
    }

    if (route.word === 'withdraw') {
      if (profile.status !== 'ON_NOTICE') return json(409, { error: 'WRONG_STATUS', status: profile.status });
      const emp = await empOf();
      if (!emp || !emp.end_date) { log('PERSON_NO_EMPLOYMENT', { tenant_id: tenantId, person_id: id }); return json(409, { error: 'NO_EMPLOYMENT' }); }
      const history = [line('status', { old: 'ON_NOTICE', new: 'ACTIVE' }), line('last_day', { old: emp.end_date, new: null })];
      await save(withdrawNoticeCommand(table, input, { expected_version: body.expected_version, emp_sk: emp.sk, old_last_day: emp.end_date, first_name: profile.first_name, last_name: profile.last_name, history }));
      log('PERSON_NOTICE_WITHDRAWN', { tenant_id: tenantId, person_id: id });
      return json(200, { version: body.expected_version + 1, status: 'ACTIVE' });
    }

    // Rehire.
    if (profile.status !== 'LEFT') return json(409, { error: 'WRONG_STATUS', status: profile.status });
    const items = [];
    let start;
    do {
      const page = await ddb.send(new QueryCommand({ TableName: table, KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': { S: pk } }, ConsistentRead: true, ...(start ? { ExclusiveStartKey: start } : {}) }));
      items.push(...(page.Items ?? []).map(unmarshall).filter((i) => i.tenant_id === tenantId));
      start = page.LastEvaluatedKey;
    } while (start);
    const emps = items.filter((i) => i.kind === 'EMP').sort((a, b) => (a.start_date < b.start_date ? 1 : -1));
    const last = emps.find((e) => e.sk === profile.open_employment) ?? emps[0];
    const ended = last?.end_date ?? last?.start_date ?? '';
    const day = body.start_date;
    if (day <= ended) return json(400, { error: 'START_BEFORE_LEFT' });
    if (day > shiftDate(today, { years: 1 })) return json(400, { error: 'TOO_FAR' });
    if (day < shiftDate(today, { months: -3 }) && !owner) return json(403, { error: 'NEEDS_OWNER' });
    if (emps.some((e) => e.sk === `EMP#${day}`)) return json(409, { error: 'CHANGED' });
    const later = items.filter((i) => (i.kind === 'JOB' || i.kind === 'PAY') && i.effective_from >= day).sort((a, b) => (a.effective_from < b.effective_from ? -1 : 1))[0];
    if (later) return json(409, { error: 'LINE_AFTER_START', effective_from: later.effective_from });
    let managerName;
    if (job.manager_id) {
      const check = await managerCheck(ddb, table, tenantId, id, job.manager_id);
      if (check.problem) return json(400, { error: check.problem });
      managerName = displayName(check.row);
    }
    const lines = items.filter((i) => i.kind === 'JOB' && i.effective_from <= ended).sort((a, b) => (a.effective_from === b.effective_from ? seqOf(b.sk) - seqOf(a.sk) : a.effective_from < b.effective_from ? 1 : -1));
    const lastLine = lines[0];
    const shorten = lastLine && !lastLine.effective_to && last?.end_date ? { effective_from: lastLine.effective_from, seq: seqOf(lastLine.sk), effective_to: last.end_date } : undefined;
    const jobInput = { ...job, ...(job.manager_id ? { manager_name: managerName } : {}) };
    const history = [
      line('status', { old: 'LEFT', new: 'NEW' }), line('start_date', { ...(profile.start_date ? { old: profile.start_date } : {}), new: day }),
      ...['job_title', 'department', 'location', 'work_type'].filter((k) => job[k]).map((k) => line(k, { new: job[k] })),
      ...(job.manager_id ? [line('manager', { new: managerName })] : []),
    ];
    let waiting = false;
    if (profile.employee_id) {
      const c = await ddb.send(new GetItemCommand({ TableName: process.env.EMPLOYEES_TABLE, Key: { employee_id: { S: profile.employee_id } }, ProjectionExpression: '#st, tenant_id', ExpressionAttributeNames: { '#st': 'stage' }, ConsistentRead: true }));
      const row = c.Item ? unmarshall(c.Item) : undefined;
      if (ownsRow(row, tenantId) && row.stage !== 'VERIFIED') { waiting = true; log('REHIRE_CASE_NOT_VERIFIED', { tenant_id: tenantId, person_id: id }); }
    }
    await save(rehireCommand(table, input, {
      expected_version: body.expected_version, old_emp_sk: last?.sk, start_date: day, job: jobInput, shorten, first_name: profile.first_name, last_name: profile.last_name, history,
    }));
    log('PERSON_REHIRED', { tenant_id: tenantId, person_id: id, employments: emps.length + 1 });
    return json(200, { version: body.expected_version + 1, status: 'NEW', start_date: day, ...(waiting ? { waiting_for_documents: true } : {}) });
  } catch (err) {
    if (err?.name === 'TransactionCanceledException') return json(409, { error: 'CHANGED' });
    console.error(JSON.stringify({ level: 'ERROR', message: 'PERSON_LEAVING_FAILED', route: route.word, name: err?.name }));
    return json(500, { error: 'Something went wrong' });
  }
};
