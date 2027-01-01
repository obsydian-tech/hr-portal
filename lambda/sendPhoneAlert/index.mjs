/** NH-528: sends one alert to a person's phones (iPhone, and Android since NH-553) when an ID waits or has been decided. */
import { createHash } from 'node:crypto';
import { DynamoDBClient, DeleteItemCommand, GetItemCommand, PutItemCommand, QueryCommand } from '@aws-sdk/client-dynamodb';
import { AdminGetUserCommand, CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { googleProject, passesFor, sendToPhones } from '../shared/phone-push.mjs';
import { isRobotEmail } from '../shared/ai-guard.mjs';
import { companyOfSignIn } from '../shared/membership.mjs';
import { modulesOf } from '../shared/modules.mjs';
import { legacyCompany, ownsItem, tenantKey } from '../shared/tenant.mjs';

for (const k of ['EMPLOYEES_TABLE', 'DOCUMENTS_TABLE', 'TENANTS_TABLE', 'PHONES_TABLE', 'COGNITO_POOL_ID', 'PUSH_KEY_SECRET']) if (!process.env[k]) throw new Error(`Missing setting ${k}`);
const db = new DynamoDBClient({});
const pool = new CognitoIdentityProviderClient({});
const secrets = new SecretsManagerClient({});

const ALERT_TYPES = ['NATIONAL_ID'];
const WORDS = {
  id_waiting: { title: 'An ID needs checking', body: 'Open Naleko People to check it.' },
  id_sent_back: { title: 'New ID photo needed', body: 'Open the app to see why.' },
  id_accepted: { title: 'Your ID is accepted', body: 'Open Naleko People to see your documents.' },
};
class Failed extends Error { constructor(name) { super('sendPhoneAlert failed'); this.name = name; } }
const text = (v) => typeof v === 'string' && v !== '';
const low = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');

function kindOf(event) {
  const d = event?.detail;
  if (event?.source !== 'naleko.onboarding' || !text(d?.employee_id) || !text(d?.document_id)) return null;
  if (event['detail-type'] === 'document.waiting') return 'id_waiting';
  if (event['detail-type'] !== 'document.reviewed') return null;
  return d.decision === 'FAILED' ? 'id_sent_back' : d.decision === 'PASSED' ? 'id_accepted' : null;
}

async function run(event, log) {
  const kind = kindOf(event);
  if (!kind) return 'event';
  const type = event['detail-type'];
  const { employee_id: employeeId, document_id: documentId, decision, decided_at: decidedAt } = event.detail;
  const company = event.detail.tenant_id ?? legacyCompany();
  Object.assign(log, { kind, document_id: documentId });
  if (!(await modulesOf(company)).includes('onboarding')) return 'company';
  log.tenant_id = company;

  const employee = (await db.send(new GetItemCommand({ TableName: process.env.EMPLOYEES_TABLE, Key: { employee_id: { S: employeeId } }, ProjectionExpression: 'employee_id, tenant_id, email, user_sub, hr_staff_email' }))).Item;
  if (!ownsItem(employee, company)) return 'employee';
  const doc = (await db.send(new GetItemCommand({
    TableName: process.env.DOCUMENTS_TABLE, Key: { employee_id: { S: employeeId }, document_id: { S: documentId } }, ConsistentRead: true,
    ProjectionExpression: 'employee_id, document_id, tenant_id, document_type, ocr_status, hr_reviewed_at',
  }))).Item;
  const still = kind === 'id_waiting' ? !doc?.hr_reviewed_at?.S : doc?.ocr_status?.S === decision && text(decidedAt) && doc?.hr_reviewed_at?.S === decidedAt;
  if (!ownsItem(doc, company) || !ALERT_TYPES.includes(doc.document_type?.S) || !still) return 'document';

  const toHr = kind === 'id_waiting';
  const asked = toHr ? low(employee.hr_staff_email?.S) : employee.user_sub?.S;
  if (!asked) return toHr ? 'no_hr' : 'no_sign_in';
  let user;
  try { user = await pool.send(new AdminGetUserCommand({ UserPoolId: process.env.COGNITO_POOL_ID, Username: asked })); } catch (e) { if (e?.name === 'UserNotFoundException') return 'no_sign_in'; throw e; }
  const at = Object.fromEntries((user.UserAttributes ?? []).map((a) => [a.Name, a.Value]));
  if (!at.sub || (toHr ? low(at.email) !== asked : at.sub !== asked)) return 'no_sign_in';
  if (user.Enabled === false || user.UserStatus !== 'CONFIRMED' || (toHr && at.email_verified !== 'true')) return 'sign_in_off';
  if ((await companyOfSignIn(at.sub)) !== company) return 'other_company';

  const listed = (await db.send(new QueryCommand({
    TableName: process.env.PHONES_TABLE, IndexName: 'by_person', KeyConditionExpression: 'person_key = :p', ExpressionAttributeValues: { ':p': { S: tenantKey(company, 'SIGNIN', at.sub) } }, ScanIndexForward: false, Limit: 10,
  }))).Items ?? [];
  const phones = [];
  for (const { pk } of listed) {
    const row = (await db.send(new GetItemCommand({ TableName: process.env.PHONES_TABLE, Key: { pk }, ConsistentRead: true }))).Item;
    const kind_ok = row?.platform?.S === 'android' || (row?.platform?.S === 'ios' && ['test', 'live'].includes(row.service?.S));
    const ok = kind_ok && row.tenant_id?.S === company && row.user_id?.S === at.sub && Number(row.expires_at?.N) > Date.now() / 1000;
    if (ok) phones.push({ pk, platform: row.platform.S, device_token: row.device_token.S, service: row.service?.S, registered_at: row.registered_at.S });
  }

  // A test login's Android phone counts as found even while Android is off: the check on the test system needs it (NH-553, A-13).
  const robot = [employee.email?.S, employee.hr_staff_email?.S, at.email].some(isRobotEmail);
  const project = googleProject();
  if (!project && phones.some((p) => p.platform === 'android')) log.note = 'google_off';
  const reach = robot || project ? phones : phones.filter((p) => p.platform !== 'android');
  log.found = reach.length;
  if (!reach.length) { log.result = 'NO_PHONE'; return null; }

  const passes = robot ? null : await passesFor(reach, async () => (await secrets.send(new GetSecretValueCommand({ SecretId: process.env.PUSH_KEY_SECRET }))).SecretString);
  if (passes?.failed.length) log.failed_at = passes.failed.map((f) => f.service);
  // No pass at all: fail before the mark, so that AWS's retry can still send.
  if (passes && !passes.ready.length) { log.result = passes.failed[0].result; throw new Failed(passes.failed[0].name); }
  const now = Date.now();
  try {
    await db.send(new PutItemCommand({
      TableName: process.env.PHONES_TABLE, ConditionExpression: 'attribute_not_exists(pk)',
      Item: {
        pk: { S: `ALERT#${createHash('sha256').update(JSON.stringify([type, company, employeeId, documentId])).digest('hex')}` }, tenant_id: { S: company },
        alerted_at: { S: new Date(now).toISOString() }, expires_at: { N: String(Math.floor(now / 1000) + 7 * 86_400) },
      },
    }));
  } catch (e) {
    if (e?.name !== 'ConditionalCheckFailedException') throw e;
    log.result = 'ALREADY'; return null;
  }
  if (robot) { log.result = 'TEST_LOGIN'; return null; }

  const { answers, refused } = await sendToPhones(passes, { title: WORDS[kind].title, body: WORDS[kind].body }, { kind, document_id: documentId });
  const failedAt = new Set(log.failed_at);
  for (const a of answers) {
    if (a.status === 200) { log.sent += 1; continue; }
    if (a.reason) log.reasons = [...new Set([...(log.reasons ?? []), a.reason])];
    if (a.gone) {
      try {
        await db.send(new DeleteItemCommand({
          TableName: process.env.PHONES_TABLE, Key: { pk: a.phone.pk }, ConditionExpression: 'tenant_id = :t AND user_id = :u AND registered_at = :r',
          ExpressionAttributeValues: { ':t': { S: company }, ':u': { S: at.sub }, ':r': { S: a.phone.registered_at } },
        }));
        log.gone += 1; continue;
      } catch { /* the row changed, or could not be deleted: it stays */ }
    }
    log.failed += 1;
    failedAt.add(a.service);
  }
  if (failedAt.size) log.failed_at = [...failedAt];
  // A service with no pass: its phones got nothing, so the run fails and the alarm sees it.
  if (passes.failed.length) { log.result = passes.failed[0].result; throw new Failed(passes.failed[0].name); }
  if (refused) { log.result = 'KEY_REFUSED'; throw new Failed('KeyRefused'); }
  log.result = log.sent ? 'SENT' : 'NOT_SENT';
  return null;
}

export const handler = async (event) => {
  const log = { event: 'phone_alert', result: 'ERROR', found: 0, sent: 0, gone: 0, failed: 0 };
  try {
    const reason = await run(event, log);
    if (reason) Object.assign(log, { result: 'SKIPPED', reason });
  } catch (e) {
    const name = /^[A-Za-z]{1,60}$/.test(e?.name ?? '') ? e.name : 'Error';
    log.error = name;
    throw e instanceof Failed ? e : new Failed(name);
  } finally { console.log(JSON.stringify(log)); }
};
