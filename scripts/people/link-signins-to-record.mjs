#!/usr/bin/env node
/**
 * NH-368 (ER-04): link the sign-ins of people who already signed in (employees.user_sub, set by the invite) to their person in
 * core-people. Dry run by default; --apply writes; --check exits 1 when a person could be linked and is not. Counts only.
 *   node scripts/people/link-signins-to-record.mjs --env dev|prod [--apply | --check] [--prod-account <id>]
 */
import { DynamoDBClient, ScanCommand, GetItemCommand, QueryCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { decideLink, linkCommand, profileReadCommand, bySigninCommand } from '../../lambda/shared/people-link.mjs';

const ACCOUNTS = { dev: '424556617428', prod: '937137806477' };
const args = process.argv.slice(2);
const usage = (msg) => { console.error(`usage: --env dev|prod [--apply | --check] [--prod-account <id>]${msg ? ` (${msg})` : ''}`); process.exit(2); };
const envAt = args.indexOf('--env');
const env = envAt >= 0 ? args[envAt + 1] : undefined;
if (!ACCOUNTS[env]) usage('no --env');
const apply = args.includes('--apply');
const check = args.includes('--check');
if (apply && check) usage('one mode');
const pa = args.indexOf('--prod-account');
const prodAccount = pa >= 0 ? args[pa + 1] : undefined;
const known = new Set(['--env', env, '--apply', '--check', '--prod-account', prodAccount]);
if (args.some((a) => !known.has(a))) usage('unknown argument');
if (env === 'prod' && apply && prodAccount !== ACCOUNTS.prod) usage('a prod apply needs --prod-account with the prod account id');

let account;
try { account = (await new STSClient({}).send(new GetCallerIdentityCommand({}))).Account; } catch { account = undefined; }
if (!account) {
  if (apply || env === 'prod') { console.error('refused: the account could not be checked'); process.exit(2); }
  console.error('warning: the account could not be checked');
} else if (account !== ACCOUNTS[env]) { console.error('refused: this login is not in the account --env names'); process.exit(2); }
if (account === ACCOUNTS.prod && prodAccount !== ACCOUNTS.prod) { console.error('refused: a production account needs --prod-account'); process.exit(2); }

const T = { employees: 'employees', tenants: `naleko-people-${env}-tenants`, core: `naleko-people-${env}-core-people` };
process.env.TENANTS_TABLE = T.tenants;
const { companyOfSignIn } = await import('../../lambda/shared/membership.mjs');
const { legacyCompany } = await import('../../lambda/shared/tenant.mjs');
const db = new DynamoDBClient({});
const S = (a) => (a && 'S' in a ? a.S : undefined);
const plainOf = (i) => (i ? Object.fromEntries(Object.entries(i).map(([k, v]) => [k, S(v)])) : undefined);

const rows = [];
let start;
do {
  const page = await db.send(new ScanCommand({ TableName: T.employees, ProjectionExpression: 'employee_id, email, tenant_id, user_sub', ExclusiveStartKey: start }));
  rows.push(...(page.Items ?? []).map(plainOf));
  start = page.LastEvaluatedKey;
} while (start);
const lower = (s) => String(s ?? '').trim().toLowerCase();
const companyOf = (r) => r.tenant_id ?? legacyCompany() ?? null;
const sameAddress = new Map();
for (const r of rows) { const k = `${companyOf(r)}|${lower(r.email)}`; sameAddress.set(k, (sameAddress.get(k) ?? 0) + 1); }

const counts = {};
const add = (k) => { counts[k] = (counts[k] ?? 0) + 1; };
let missing = 0;
for (const r of rows.filter((x) => x.user_sub)) {
  try {
    const company = companyOf(r);
    if (!company) { add('no_company'); continue; }
    const soc = await companyOfSignIn(r.user_sub);
    const got = await db.send(new GetItemCommand(profileReadCommand(T.core, { tenant_id: company, person_id: r.employee_id })));
    const profile = plainOf(got.Item);
    const base = { sub: r.user_sub, email: r.email, emailVerified: true, tenantId: company, companies: soc === company ? 1 : 0, rowsWithAddress: sameAddress.get(`${company}|${lower(r.email)}`), employeeRow: { employee_id: r.employee_id, user_sub: r.user_sub }, profile };
    let d = decideLink({ ...base, bySignin: [] });
    if (d.link) d = decideLink({ ...base, bySignin: (await db.send(new QueryCommand(bySigninCommand(T.core, { tenant_id: company, sub: r.user_sub })))).Items ?? [] });
    if (!d.link) { add(d.reason); continue; }
    if (check) { missing++; add('not_linked'); continue; }
    if (!apply) { add('would_link'); continue; }
    try {
      await db.send(new UpdateItemCommand(linkCommand(T.core, { tenant_id: company, person_id: r.employee_id, sub: r.user_sub, email_as_read: profile.work_email, employee_id: r.employee_id, now: new Date().toISOString() })));
      add('linked');
    } catch (e) {
      if (e?.name === 'ConditionalCheckFailedException') add('changed'); else throw e;
    }
  } catch { add('error'); }
}
for (const k of ['linked', 'already', 'no_person', 'conflict', 'signin_taken', 'status', 'error']) counts[k] ??= 0;
for (const [k, v] of Object.entries(counts)) console.log(`${k}: ${v}`);
if (check && (missing > 0 || counts.error > 0)) process.exit(1);
if (counts.error > 0) process.exit(1);
