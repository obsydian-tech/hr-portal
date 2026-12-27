// NH-403: copied from ../../nh-396/fake-aws (code added only, marked "NH-403").
// NH-396: copied from ../../nh-396-cap/fake-aws (code added only where marked "NH-396").
// NH-396-cap: copied from ../../nh-394/fake-aws (code added only, marked "NH-396-cap": world.fail may also name a table and a key start).
// NH-394: copied from ../../nh-374/fake-aws unchanged.
// NH-374: copied from ../../nh-376/fake-aws (code added only, marked "NH-374").
// NH-376: copied from ../../nh-395/fake-aws (code added only, marked "NH-376").
// NH-395: copied from ../../nh-373/fake-aws (code added only, marked "NH-395": this card's core-people table name).
// NH-373: copied from ../../nh-372/fake-aws (code added only, marked "NH-373": this card's table name, and the open_requests index).
// NH-372: copied from ../../nh-370/fake-aws (code added only, marked "NH-372": the table name the tests give CORE_PEOPLE_TABLE, the
// by_signin index (user_sub, tenant_id) that answers its keys only, as the real KEYS_ONLY index does).
// NH-370: copied from ../../nh-369/fake-aws (code added only, marked "NH-370": the table name, a table Query in sort-key order, a projection
// that follows a dotted path (a.b keeps only b inside the map a), and KMS that records the KeyId it was asked for).
// NH-369: copied from ../../nh-367/fake-aws (code added only, marked "NH-369": the core-people table under the name the tests give
// CORE_PEOPLE_TABLE).
// NH-367: copied from ../../rec-06.1/fake-aws (code added only, each piece marked "NH-367": the core-people tables' keys here, and in
// client-dynamodb.mjs a transaction that names one item twice or holds more than 100 items is refused, as DynamoDB refuses it).
// REC-04: copied from ../../rec-03/fake-aws (code added only: the roles table's key).
// TEN-03: copied from ../../ten-01/fake-aws (code added only); the world file is named by TEN03_WORLD.
// TEN-01: copied from ../../be-17/fake-aws (BE-17 tests, 7f1442c); the world file is named by TEN03_WORLD.
// BE-17: copied from ../../onb-15/fake-aws (ONB-15 lock); the world file is named by BE17_WORLD.
// The fake world, read from the file named by BE17_WORLD (copied from ../../onb-07/fake-aws): the tables (row by row, as
// DynamoDB stores them) and the S3 objects. Every call any fake answers is
// recorded in `calls`; run.mjs hands the tables back after the handler, so the next run sees its writes.
import { readFileSync } from 'node:fs';
export const world = JSON.parse(readFileSync(process.env.TEN03_WORLD, 'utf8'));
world.tables ??= {};
export const calls = [];
export const KEYS = {
  // TEN-03: the TalentFlow, IT and bundle tables (talent-flow-infra/*.tf, infra/it-provisioning.tf, provisioning-bundles.tf).
  'talent-flow-state': ['PK', 'SK'],
  'talent-flow-config': ['PK', 'SK'],
  'talent-flow-idempotency-keys': ['idempotencyKey'],
  'talent-flow-intelligence-dismissals': ['PK', 'SK'],
  'talent-flow-notifications': ['PK', 'SK'],
  'talent-flow-events': ['PK', 'SK'],
  'it-tasks': ['taskId'],
  'provisioning-bundles': ['bundleId'],
  // TEN-03: ONB-05's consent rows (infra/dynamodb.tf).
  employee_consents: ['employee_id', 'notice_version'],
  employees: ['employee_id'],
  documents: ['employee_id', 'document_id'],
  'document-verification': ['verificationId'],
  // BE-17: the other tables the nine routes touch.
  'external-verification-requests': ['request_id'],
  'talent-flow-pending-actions': ['actionId'],
  NalekoAiRateLimit: ['pk'],
  'naleko-agent-audit': ['pk', 'sk'],
  'naleko-prompt-cache': ['pk'],
  'naleko-pending-actions': ['actionId'],
  // TEN-01: the company list (pk USER#<sub> or TENANT#<id>, sk TENANT#<id> or PROFILE).
  'naleko-people-dev-tenants': ['pk', 'sk'],
  // MOD-01: the prod company list, for the module script's --env prod runs (only ever the fake here).
  'naleko-people-prod-tenants': ['pk', 'sk'],
  // TEN-03: the invite rows, the consent rows, the onboarding audit and TalentFlow's user rows.
  employee_invites: ['token_hash'],
  'onboarding-events': ['pk', 'sk'],
  'talent-flow-users': ['PK', 'SK'],
  'naleko-idempotency-keys': ['idempotencyKey'],
  // REC-04: the roles table (rule 1: pk TENANT#<id>, sk ROLE#<id>).
  'talent-flow-roles': ['pk', 'sk'],
  // NH-367 (code added only): the core-people table (infra/core-people.tf: pk, sk) under the name the tests give CORE_PEOPLE_TABLE, and its dev name.
  'nh367-core-people-under-test': ['pk', 'sk'],
  'naleko-people-dev-core-people': ['pk', 'sk'],
  // NH-374 (code added only): the prod name, so a run that wrongly reaches prod would find rows and write (the account tests of the back-fill script).
  'naleko-people-prod-core-people': ['pk', 'sk'],
  // NH-369 (code added only): the name the tests give CORE_PEOPLE_TABLE (no code can guess it).
  'nh369-core-people-under-test': ['pk', 'sk'],
  // NH-370 (code added only): the name the tests give CORE_PEOPLE_TABLE (no code can guess it).
  'nh370-core-people-under-test': ['pk', 'sk'],
  // NH-372 (code added only): the name the tests give CORE_PEOPLE_TABLE (no code can guess it).
  'nh372-core-people-under-test': ['pk', 'sk'],
  // NH-373 (code added only): the name the tests give CORE_PEOPLE_TABLE (no code can guess it).
  'nh373-core-people-under-test': ['pk', 'sk'],
  // NH-395 (code added only): the name the tests give CORE_PEOPLE_TABLE.
  'nh395-core-people-under-test': ['pk', 'sk'],
  // NH-376 (code added only): the name the tests give CORE_PEOPLE_TABLE.
  'nh376-core-people-under-test': ['pk', 'sk'],
  // NH-403 (code added only): the reminders' claims table (infra/reminders.tf) and the dev-only table of password codes (infra/dynamodb.tf).
  'naleko-people-dev-reminders': ['pk'],
  'naleko-people-dev-reset-test-sink': ['email'],
  // NH-374 (code added only): the name the tests give CORE_PEOPLE_TABLE.
  'nh374-core-people-under-test': ['pk', 'sk'],
};

/**
 * BE-17: global secondary indexes the routes query (index name -> its key attributes). A Query on an
 * index matches its KeyConditionExpression against every row of the table, as DynamoDB does.
 */
/** TEN-03: the tables that have a tenant-index in Terraform (infra/dynamodb.tf, infra/tenancy.tf). A Query on any other table's tenant-index fails, as in AWS. */
export const TENANT_INDEX_TABLES = ['employees', 'documents', 'document-verification', 'naleko-people-dev-tenants'];

export const INDEXES = {
  // TEN-03: the indexes the TalentFlow, IT and bundle code uses today, plus any the harness read from Terraform (world.indexes).
  GSI1: ['GSI1PK'],
  GSI2: ['GSI2PK'],
  'GSI1-active-configs': ['GSI1PK'],
  byTenantStatus: ['tenantId', 'taskStatus'],
  byCandidateId: ['candidateId'],
  byHmId: ['hmUserId'],
  ...(world.indexes ?? {}),
  'employeeId-index': ['employeeId'],
  'email-index': ['email'],
  'created_by-index': ['created_by'],
  // TEN-03: the company index (sparse: only rows with tenant_id are in it) and the other indexes the routes use.
  'tenant-index': ['tenant_id'],
  'employee-index': ['employee_id'],
  'employeeId-timestamp-index': ['employeeId'],
  EmailIndex: ['GSI1PK'],
  // NH-372 (code added only): core-people's by_signin index (infra/core-people.tf: hash user_sub, range tenant_id, KEYS_ONLY).
  by_signin: ['user_sub', 'tenant_id'],
  // NH-373 (code added only): core-people's open_requests index (infra/core-people.tf: hash tenant_id, range req_open, sparse).
  open_requests: ['tenant_id', 'req_open'],
  // NH-376 (code added only): core-people's due_dates index (infra/core-people.tf: hash due, range due_at, sparse), read by peopleDaily.
  due_dates: ['due', 'due_at'],
  // NH-374 (code added only): core-people's bank_account index (infra/core-people.tf: hash tenant_id, range bank_hash, KEYS_ONLY).
  bank_account: ['tenant_id', 'bank_hash'],
};

/**
 * BE-17: world.fail = { service, ops?, message } makes every matching call throw an Error with that
 * message (after it is recorded), so a test can see whether an exception's words reach the answer.
 */
export function failIfAsked(service, op, input) {
  const f = world.fail;
  if (!f || f.service !== service) return;
  if (Array.isArray(f.ops) && !f.ops.includes(op)) return;
  // NH-396-cap (code added only): `table` fails only calls on that table; `pk` only calls whose Key.pk starts with it.
  if (f.table !== undefined && input?.TableName !== f.table) return;
  if (f.pk !== undefined && !String(input?.Key?.pk?.S ?? '').startsWith(f.pk)) return;
  // REC-12: `nth` fails only the nth matching call (1 = the first); the others go through.
  if (f.nth !== undefined) { f.seen = (f.seen ?? 0) + 1; if (f.seen !== f.nth) return; }
  const e = new Error(f.message);
  e.name = f.name ?? 'InternalServerError';
  e.$fault = 'server';
  e.$metadata = { httpStatusCode: 500 };
  throw e;
}
export function table(name) {
  const t = world.tables[name];
  if (!t) throw new Error(`fake DynamoDB: no table ${name}`);
  return { rows: t, keys: KEYS[name] ?? (() => { throw new Error(`fake DynamoDB: no key for table ${name}`); })() };
}
export function awsError(name, message) {
  const e = new Error(message ?? name);
  e.name = name;
  e.$fault = 'client';
  e.$metadata = { httpStatusCode: 400 };
  return e;
}
