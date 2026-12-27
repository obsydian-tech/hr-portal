#!/usr/bin/env node
/**
 * NH-449 (ER-16 follow-up) step A: say, per company, how many people with a work email are tied to a sign-in and why the others are not.
 * Read-only: the client below refuses every command that is not a read. Counts only: no name, address, sign-in id or person id is printed.
 *   node scripts/people/explain-unlinked.mjs --env dev|prod [--prod-account <id>]
 * Companies come from the tenants table; people from one by_company Query per company (which does not project user_sub, so each person's
 * PROFILE is read once); the old onboarding rows from the employees table. Cognito is never read.
 */
import { DynamoDBClient, ScanCommand, GetItemCommand, QueryCommand } from '@aws-sdk/client-dynamodb';
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { LINK_REASONS, LINK_STATUSES, profileReadCommand, bySigninCommand } from '../../lambda/shared/people-link.mjs';

const ACCOUNTS = { dev: '424556617428', prod: '937137806477' };
const args = process.argv.slice(2);
const usage = (msg) => { console.error(`usage: --env dev|prod [--prod-account <id>]${msg ? ` (${msg})` : ''}`); console.error('The causes will not add up to the not-tied total: a person can have more than one cause, or none of the listed ones.'); process.exit(2); };
const envAt = args.indexOf('--env');
const env = envAt >= 0 ? args[envAt + 1] : undefined;
if (!ACCOUNTS[env]) usage('no --env');
const pa = args.indexOf('--prod-account');
const prodAccount = pa >= 0 ? args[pa + 1] : undefined;
const known = new Set(['--env', env, '--prod-account', prodAccount]);
if (args.some((a) => !known.has(a))) usage('unknown argument');
if (env === 'prod' && prodAccount !== ACCOUNTS.prod) usage('a prod run needs --prod-account with the prod account id');

let account;
try { account = (await new STSClient({}).send(new GetCallerIdentityCommand({}))).Account; } catch { account = undefined; }
if (!account) { console.error('refused: the account could not be checked'); process.exit(2); }
if (account !== ACCOUNTS[env]) { console.error('refused: this login is not in the account --env names'); process.exit(2); }
if (account === ACCOUNTS.prod && prodAccount !== ACCOUNTS.prod) { console.error('refused: a production account needs --prod-account'); process.exit(2); }

const T = { employees: 'employees', tenants: `naleko-people-${env}-tenants`, core: `naleko-people-${env}-core-people` };
const READ = new Set([ScanCommand, GetItemCommand, QueryCommand]);
const { legacyCompany } = await import('../../lambda/shared/tenant.mjs');
const companyOfRow = (r) => r.tenant_id ?? legacyCompany() ?? null; // an old row with no company is the founding company's, as in the link script
const inner = new DynamoDBClient({});
const db = { send: (cmd, opts) => { if (!READ.has(cmd.constructor)) throw new Error('read-only'); return inner.send(cmd, opts); } };
const S = (a) => (a && 'S' in a ? a.S : undefined);
const plainOf = (i) => (i ? Object.fromEntries(Object.entries(i).map(([k, v]) => [k, S(v)])) : undefined);
const lower = (s) => String(s ?? '').trim().toLowerCase();
const all = async (make) => { const out = []; let start; do { const page = await db.send(make(start)); out.push(...(page.Items ?? [])); start = page.LastEvaluatedKey; } while (start); return out; };

const companies = (await all((ExclusiveStartKey) => new ScanCommand({ TableName: T.tenants, FilterExpression: 'sk = :p', ExpressionAttributeValues: { ':p': { S: 'PROFILE' } }, ProjectionExpression: 'pk, tenant_id', ExclusiveStartKey })))
  .map(plainOf).filter((i) => i.tenant_id && i.pk === `TENANT#${i.tenant_id}`).map((i) => i.tenant_id);
const rows = (await all((ExclusiveStartKey) => new ScanCommand({ TableName: T.employees, ProjectionExpression: 'employee_id, email, tenant_id, user_sub', ExclusiveStartKey }))).map(plainOf);

// Names the script prints come from the one list in people-link.mjs (its own two are the ones that are about the data, not the sign-in).
const FROM_LIST = ['status', 'two_rows', 'no_employee_row', 'no_employee_id', 'signin_taken'].filter((k) => LINK_REASONS.includes(k));
const BUCKETS = ['no_work_email', 'two_people_one_address', ...FROM_LIST];
let n = 0;
for (const t of companies) {
  n++;
  const people = (await all((ExclusiveStartKey) => new QueryCommand({ TableName: T.core, IndexName: 'by_company', KeyConditionExpression: 'tenant_id = :t', ExpressionAttributeValues: { ':t': { S: t } }, ExclusiveStartKey })))
    .map(plainOf).filter((i) => i.kind === 'PROFILE' && i.person_id);
  const profiles = [];
  for (const p of people) {
    const got = await db.send(new GetItemCommand(profileReadCommand(T.core, { tenant_id: t, person_id: p.person_id })));
    if (got.Item) profiles.push({ id: p.person_id, ...plainOf(got.Item) });
  }
  const sharing = new Map();
  for (const p of profiles) if (lower(p.work_email)) sharing.set(lower(p.work_email), (sharing.get(lower(p.work_email)) ?? 0) + 1);
  const mine = rows.filter((r) => companyOfRow(r) === t);
  const c = Object.fromEntries(['people', 'with_work_email', 'tied', ...BUCKETS].map((k) => [k, 0]));
  const bump = (k) => { if (k in c) c[k]++; };
  for (const p of profiles) {
    c.people++;
    if (lower(p.work_email)) c.with_work_email++;
    if (p.user_sub) { c.tied++; continue; }
    if (!lower(p.work_email)) { bump('no_work_email'); continue; }
    if (!LINK_STATUSES.includes(p.status)) { bump('status'); continue; }
    if (sharing.get(lower(p.work_email)) > 1) { bump('two_people_one_address'); continue; }
    const same = mine.filter((r) => lower(r.email) === lower(p.work_email));
    if (same.length > 1) { bump('two_rows'); continue; }
    if (same.length === 0) { bump('no_employee_row'); continue; }
    if (!same[0].employee_id) { bump('no_employee_id'); continue; }
    if (same[0].user_sub) {
      const q = await db.send(new QueryCommand(bySigninCommand(T.core, { tenant_id: t, sub: same[0].user_sub })));
      if ((q.Items ?? []).some((i) => S(i.pk) !== `TENANT#${t}#PERSON#${p.id}`)) bump('signin_taken');
    }
  }
  for (const [k, v] of Object.entries(c)) console.log(`company ${n} ${k}: ${v}`);
}
console.log(`companies: ${companies.length}`);
