#!/usr/bin/env node
/**
 * NH-366 (ER-02).
 * Copies today's people (`employees` rows with their HR-approved ID and bank documents) into the core-people record, safely repeatable.
 *
 *   node scripts/people/copy-employees-to-record.mjs --env dev|prod [--profile x] [--tenant <ten_id>] [--apply|--check] [--prod-account 937137806477]
 *
 * Default is a dry run (counts only, no write). --apply writes. --check compares the two stores. Before any read the account the
 * sign-in reaches is checked against --env, and the script fails closed when AWS gives no answer.
 * Output is counts, and for --check mismatches employee ids and field names only.
 */
import { execFileSync } from 'node:child_process';
import { DynamoDBClient, QueryCommand, ScanCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { KMSClient, EncryptCommand } from '@aws-sdk/client-kms';
import { buildItem, marshall, newPersonCommand, personKey } from '../../lambda/shared/people-items.mjs';
import { COPY_ACTOR, fillSecureCommand, recordFromEmployee, sastDate, secureFor, whyNotFilled } from '../../lambda/shared/people-mirror.mjs';
import { TENANT_ID_PATTERN } from '../../lambda/shared/tenant.mjs';

const PROD_ACCOUNT = '937137806477';
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const env = opt('--env');
const only = opt('--tenant');
const profile = opt('--profile');
const prodAccount = opt('--prod-account');
const mode = args.includes('--apply') ? 'apply' : args.includes('--check') ? 'check' : 'dry';

const usage = (why) => { console.error(`${why}\nUsage: copy-employees-to-record.mjs --env dev|prod [--profile x] [--tenant <ten_id>] [--apply|--check] [--prod-account ${PROD_ACCOUNT}]`); process.exit(2); };
if (!['dev', 'prod'].includes(env)) usage('--env must be dev or prod.');
if (only !== undefined && !TENANT_ID_PATTERN.test(only)) usage('--tenant must be a company id.');
if (env === 'prod' && mode === 'apply' && prodAccount !== PROD_ACCOUNT) usage('Prod needs --prod-account with the prod account number, after the separate yes.');
if (profile) process.env.AWS_PROFILE = profile;
const region = process.env.AWS_REGION ?? 'af-south-1';

let account;
try {
  account = execFileSync('aws', ['sts', 'get-caller-identity', '--query', 'Account', '--output', 'text', '--region', region], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
} catch { account = undefined; }
if (!account) {
  if (mode === 'apply' || env === 'prod') usage('Could not ask AWS which account this sign-in reaches, so nothing was read or written.');
  console.error('Warning: could not ask AWS which account this sign-in reaches, so the account was not checked.');
} else {
  if (env === 'prod' && account !== PROD_ACCOUNT) usage('--env prod, but this sign-in is not the prod account. Nothing was read or written.');
  if (env === 'dev' && account === PROD_ACCOUNT) usage('--env dev, but this sign-in is the prod account. Nothing was read or written.');
}

const ddb = new DynamoDBClient({ region });
const TABLE = `naleko-people-${env}-core-people`;
let kms;
const encrypt = async (text) => {
  kms ??= new KMSClient({ region });
  const out = await kms.send(new EncryptCommand({ KeyId: 'alias/naleko-onboarding-pii', Plaintext: Buffer.from(text, 'utf8') }));
  return Buffer.from(out.CiphertextBlob).toString('base64');
};
const counts = {};
const add = (k, n = 1) => { counts[k] = (counts[k] ?? 0) + n; };
const mismatches = [];
const plainOf = (item) => Object.fromEntries(Object.entries(item).map(([k, v]) => [k, 'S' in v ? v.S : 'N' in v ? Number(v.N) : 'BOOL' in v ? v.BOOL : 'M' in v ? plainOf(v.M) : undefined]));

async function all(input) {
  const out = [];
  let start;
  do {
    const page = await ddb.send(new (input.KeyConditionExpression ? QueryCommand : ScanCommand)({ ...input, ...(start ? { ExclusiveStartKey: start } : {}) }));
    out.push(...(page.Items ?? []));
    start = page.LastEvaluatedKey;
  } while (start);
  return out;
}

const employees = (await all({ TableName: 'employees' })).map(plainOf);
const companies = new Set(employees.map((e) => e.tenant_id).filter((t) => TENANT_ID_PATTERN.test(t ?? '')));
const today = sastDate(new Date());
let failed = false;

for (const row of employees) {
  if (!TENANT_ID_PATTERN.test(row.tenant_id ?? '')) { if (only === undefined) { add('no company'); failed = true; } continue; }
  if (only !== undefined && row.tenant_id !== only) continue;
  add('employees read');
  const rec = recordFromEmployee(row, today);
  if (!rec) { add('unreadable'); failed = true; continue; }
  const tenantId = rec.tenant_id;
  const id = rec.person_id;
  const documents = (await all({ TableName: 'documents', KeyConditionExpression: 'employee_id = :e', ExpressionAttributeValues: { ':e': { S: id } } })).map(plainOf);
  const verifications = (await all({ TableName: 'document-verification', IndexName: 'employeeId-index', KeyConditionExpression: 'employeeId = :e', ExpressionAttributeValues: { ':e': { S: id } } })).map(plainOf);
  const existing = (await all({ TableName: TABLE, KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': { S: personKey(tenantId, id) } } })).map(plainOf);
  const profile = existing.find((i) => i.sk === 'PROFILE');
  const secureNow = existing.find((i) => i.sk === 'SECURE');
  const sec = await secureFor({ row, tenantId, documents, verifications, encrypt: mode === 'check' ? async (t) => `check:${t.length}` : encrypt, counts, held: mode === 'check' ? {} : (secureNow ?? {}) });
  if (rec.startFromCreation) add('start date taken from creation');

  if (mode === 'check') {
    for (const other of companies) {
      if (other === tenantId) continue;
      if ((await all({ TableName: TABLE, KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': { S: personKey(other, id) } } })).length) { add('cross-company'); failed = true; }
    }
    if (!profile) { add('no record'); mismatches.push([id, 'PROFILE']); continue; }
    if (!['migration', 'app'].includes(profile.origin)) { add('diverged by design'); continue; }
    const want = { first_name: rec.profile.first_name, last_name: rec.profile.last_name, work_email: rec.profile.work_email, phone: rec.profile.phone, department: rec.job.department, job_title: rec.job.job_title, start_date: rec.profile.start_date, employee_id: id };
    for (const [f, v] of Object.entries(want)) if ((profile[f] ?? '') !== (v ?? '')) mismatches.push([id, f]);
    if (!existing.some((i) => String(i.sk).startsWith('EMP#'))) mismatches.push([id, 'EMP']);
    if (!existing.some((i) => String(i.sk).startsWith('JOB#'))) mismatches.push([id, 'JOB']);
    if (sec.fields.id_number && (secureNow?.id_number?.ct !== sec.fields.id_number.ct || (secureNow?.id_number?.last4 ?? '') !== (sec.fields.id_number.last4 ?? ''))) mismatches.push([id, 'id_number']);
    if (sec.fields.bank_account && (secureNow?.bank_account?.last4 ?? '') !== (sec.fields.bank_account.last4 ?? '')) mismatches.push([id, 'bank_account']);
    continue;
  }

  const who = { tenant_id: tenantId, person_id: id, origin: 'migration', changed_by: COPY_ACTOR, changed_at: new Date().toISOString() };
  try {
    if (!profile) {
      const cmd = newPersonCommand(TABLE, who, { profile: rec.profile, employment: rec.employment, job: rec.job });
      if (Object.keys(sec.fields).length) cmd.TransactItems.push({ Put: { TableName: TABLE, Item: marshall(buildItem('SECURE', { ...who, ...sec.fields, proof_document_id: sec.proof_document_id })), ConditionExpression: 'attribute_not_exists(pk)' } });
      if (mode === 'apply') await ddb.send(new TransactWriteItemsCommand(cmd));
      add(mode === 'apply' ? 'people copied' : 'people to copy');
      if (sec.fields.id_number) add('id numbers used');
      if (sec.fields.bank_account) add('bank letters used');
      continue;
    }
    add('already there');
    for (const [field, value] of Object.entries(sec.fields)) {
      if (secureNow?.[field] !== undefined) { add('kept'); continue; }
      if (mode === 'apply') {
        try { await ddb.send(new TransactWriteItemsCommand(fillSecureCommand({ table: TABLE, tenantId, personId: id, field, value, proof: sec.proof_document_id, origin: 'migration', changedBy: COPY_ACTOR, at: who.changed_at }))); } catch (e) { if (whyNotFilled(e) === 'kept') add('kept'); else add('unreadable'); continue; }
      }
      add(field === 'bank_account' ? 'bank letters used' : 'id numbers used');
    }
  } catch (e) {
    add('unreadable');
    failed = true;
  }
}
if (mode === 'check') {
  const ids = new Set(employees.map((e) => e.employee_id));
  for (const t of companies) {
    if (only !== undefined && t !== only) continue;
    const rows = await all({ TableName: TABLE, IndexName: 'by_company', KeyConditionExpression: 'tenant_id = :t', ExpressionAttributeValues: { ':t': { S: t } } });
    for (const r of rows.map(plainOf)) if (r.kind === 'PROFILE' && !ids.has(r.person_id)) add('no case');
  }
}
for (const [k, v] of Object.entries(counts)) console.log(`${k}: ${v}`);
for (const [id, f] of mismatches) console.log(`mismatch ${id} ${f}`);
process.exit(mismatches.length || failed ? 1 : 0);
