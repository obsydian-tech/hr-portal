// NH-321: copied from ../../rec-08/fake-aws (code added only, marked "NH-321": world.onCall adds S3 objects when a named call is made, so a test can put
// a file into a folder in the middle of a run, as an upload landing during a removal would).
// REC-08: copied from ../../rec-10/fake-aws (code added only: the world file is named by REC08_WORLD; the removal log table's key;
// world.fail may name `tables` (only a call touching one of them fails) and `times` (only the first N matching calls fail)).
// REC-10: copied from ../../chat-05/fake-aws (code added only: the world file is named by REC10_WORLD; the roles table's key;
// Cognito, Step Functions, SQS, STS and Postmark fakes copied from ../../rec-05.4/fake-aws; a Lambda client that runs the real handler,
// copied from ../../onb-22/fake-aws, named by REC10_FUNCTIONS; a run may start several calls at once).
// TEN-03: copied from ../../ten-01/fake-aws (code added only); the world file is named by TEN03_WORLD.
// TEN-01: copied from ../../be-17/fake-aws (BE-17 tests, 7f1442c); the world file is named by TEN03_WORLD.
// BE-17: copied from ../../onb-15/fake-aws (ONB-15 lock); the world file is named by BE17_WORLD.
// The fake world, read from the file named by BE17_WORLD (copied from ../../onb-07/fake-aws): the tables (row by row, as
// DynamoDB stores them) and the S3 objects. Every call any fake answers is
// recorded in `calls`; run.mjs hands the tables back after the handler, so the next run sees its writes.
import { readFileSync } from 'node:fs';
export const world = JSON.parse(readFileSync(process.env.REC08_WORLD, 'utf8'));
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
  'naleko-prompt-cache': ['cacheKey'],
  'naleko-pending-actions': ['actionId'],
  // CHAT-02: the stored chats (infra: ask-batsi-chats) and the TalentFlow chat's own tables.
  'ask-batsi-chats': ['pk', 'sk'],
  'talent-flow-agent-audit': ['pk', 'sk'],
  'talent-flow-ai-rate-limit': ['pk', 'sk'], // nh-451: Terraform's keys (talent-flow-dynamodb.tf)
  'talent-flow-prompt-cache': ['cacheKey'],
  // TEN-01: the company list (pk USER#<sub> or TENANT#<id>, sk TENANT#<id> or PROFILE).
  'naleko-people-dev-tenants': ['pk', 'sk'],
  // MOD-01: the prod company list, for the module script's --env prod runs (only ever the fake here).
  'naleko-people-prod-tenants': ['pk', 'sk'],
  // TEN-03: the invite rows, the consent rows, the onboarding audit and TalentFlow's user rows.
  employee_invites: ['token_hash'],
  'onboarding-events': ['pk', 'sk'],
  'talent-flow-users': ['PK', 'SK'],
  'naleko-idempotency-keys': ['idempotencyKey'],
  // REC-10: the roles table (REC-04: pk TENANT#<id>, sk ROLE#<id>).
  'talent-flow-roles': ['pk', 'sk'],
  // REC-08: the removal log (PK TENANT#<id>, SK <at>#<run id>).
  'recruitment-removals': ['PK', 'SK'],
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
};

/**
 * BE-17: world.fail = { service, ops?, message } makes every matching call throw an Error with that
 * message (after it is recorded), so a test can see whether an exception's words reach the answer.
 */
export function failIfAsked(service, op, touched = []) {
  const f = world.fail;
  if (!f || f.service !== service) return;
  if (Array.isArray(f.ops) && !f.ops.includes(op)) return;
  // REC-08: only calls that touch one of `tables`; only the first `times` of them.
  if (Array.isArray(f.tables) && !touched.some((t) => f.tables.includes(t))) return;
  if (Number.isInteger(f.times)) { f.used = (f.used ?? 0) + 1; if (f.used > f.times) return; }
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

// NH-321 (code added only): world.onCall = [{ match: { service, op, has? }, add?: [{ bucket, Key, VersionId, ContentType?, Size?, Body? }], set?: [...] }].
// Right after the first recorded call whose service and op are the same, and whose recorded text holds `has` (when given), the objects
// are added to the bucket, once. Nothing else changes.
const realPush = calls.push.bind(calls);
calls.push = (...items) => {
  const n = realPush(...items);
  for (const c of items) {
    for (const hook of world.onCall ?? []) {
      if (hook.done || c.service !== hook.match?.service || c.op !== hook.match?.op) continue;
      if (hook.match.has !== undefined && !JSON.stringify(c).includes(hook.match.has)) continue;
      hook.done = true;
      world.s3 ??= {};
      for (const o of hook.add ?? []) (world.s3[o.bucket] ??= []).push({ Key: o.Key, VersionId: o.VersionId, ...(o.ContentType ? { ContentType: o.ContentType } : {}), ...(o.Size !== undefined ? { Size: o.Size } : {}), ...(o.Body ? { Body: o.Body } : {}) });
      // `set: [{ table, key, attrs }]` writes attributes (as DynamoDB stores them) onto the row with that key, as another writer would.
      for (const u of hook.set ?? []) {
        const row = (world.tables[u.table] ?? []).find((r) => Object.entries(u.key).every(([k, v]) => JSON.stringify(r[k]) === JSON.stringify(v)));
        if (row) Object.assign(row, u.attrs);
      }
    }
  }
  return n;
};
