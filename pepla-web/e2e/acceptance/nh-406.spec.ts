import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { blocks, stripComments, tfFiles } from './support/infra-harness';
import { settingsOf } from './support/ten-01/tf';
import {
  A, AC9_EMAIL, B, CALLER, EXISTING, FILE, NEW_EMAIL, NEW_PERSON, REPO, SEED_TENANTS, TENANTS, USERS,
  addUser, cognitoOps, describeRun, member, membersOf, newSub, order, preToken, rows, runFile, runSeed, settings, tokenCompany, world, writes,
  type Run, type World,
} from './support/nh-406/world';

/**
 * NH-406 (MT-04 follow-up) · The add-user route gives a new sign-in its company (the Administrator's own), so a company B Administrator can never
 * make a company A person (Jira NH-406, red). Lock acceptance-lock/nh-406. Spec: onboarding-cards/specs/NH-406.md. Card notes: cards/nh-406.md.
 *
 * AC-1..AC-8 run the real lambda/adminCreateUser (and the real Naleko sign-in trigger, lambda/tenantPreToken) against a fake AWS
 * (support/nh-406/fake-aws), read Terraform and the settings check as text, and run scripts/ci/seed-dev.py against a fake boto3
 * (support/nh-406/seed-run.py): no browser, no AWS, no AI. AC-9 is the one dev test (@pepla-dev, desktop only): a new write on the
 * encrypted company list, a new key line and a new Cognito permission, which the stand-ins cannot prove.
 */

const once = (): void => {
  test.skip(ON_DEV, 'Runs before merge: it runs code against a fake AWS or reads files.');
  test.skip(test.info().project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

const ID = /^ten_[0-9a-z]{26}$/;
/** The sub the fake gives the first sign-in made in world() (its counter starts at 400). */
const FIRST_NEW_SUB = 'sub-401-new';
const MEMBER_PUT = (r: Run) => writes(r).filter((c) => c.op === 'PutItem' && c.table === TENANTS);
const USERS_PUT = (r: Run) => writes(r).filter((c) => c.op === 'PutItem' && c.table === USERS);
const ADDRESSES = [NEW_EMAIL, NEW_PERSON.email, EXISTING.email];
/** Company list rows a run added (compared with the world it started from). */
const added = (r: Run, from: World = world()) => {
  const before = new Set(from.tables[TENANTS]!.map((x) => JSON.stringify(x)));
  return (r.tables[TENANTS] ?? []).filter((x) => !before.has(JSON.stringify(x))).map((x) => rows({ tables: { t: [x] } }, 't')[0]!);
};

test.describe('NH-406 · The add-user route gives the new sign-in the Administrator\'s own company', () => {
  // ------------------------------------------------------------------------------------------------ AC-1 one Member row
  test('AC-1 One Member row, the caller\'s company: A\'s Administrator adds a person (old and new body) and gets exactly one row for A; B\'s gets one for B and none for A; the users row names the same company', async () => {
    once();
    for (const [company, other] of [[A, B], [B, A]] as const) {
      for (const [label, body] of [['old body roles: [HM]', { roles: ['HM'] }], ['new body role: manager', { role: 'manager' }]] as const) {
        const what = `${company === A ? 'A' : 'B'}'s Administrator, ${label}`;
        const r = addUser({ company }, body);
        expect.soft(r.status, `${what}: 201 (${describeRun(r)})`).toBe(201);
        const sub = newSub(r);
        expect.soft(sub, `${what}: a sign-in was made`).toBe(FIRST_NEW_SUB);
        expect.soft(added(r), `${what}: the company list holds exactly one new item, the Member row USER#<new sub> / TENANT#<own company>`).toEqual([
          { pk: `USER#${sub}`, sk: `TENANT#${company}`, tenant_id: company, created_at: expect.any(String) },
        ]);
        expect.soft(membersOf(r, sub).map((m) => m['tenant_id']), `${what}: no row for the other company`).not.toContain(other);
        const profile = rows(r, USERS).find((u) => u['PK'] === `USER#${sub}`);
        expect.soft(profile?.['tenant_id'], `${what}: the talent-flow-users row names the same company as the Member row`).toBe(company);
        expect.soft(MEMBER_PUT(r).length, `${what}: one write on the company list`).toBe(1);
      }
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-2 body cannot choose
  test('AC-2 The body cannot choose the company: B\'s Administrator names company A as tenant_id, tenantId, company, companyId and tenant in the body, the query and the headers; the Member row is B\'s and nothing names A', async () => {
    once();
    const names = ['tenant_id', 'tenantId', 'company', 'companyId', 'tenant'];
    const toA = Object.fromEntries(names.map((n) => [n, A]));
    const runs: Array<[string, Run]> = [
      ['in the body', addUser({ company: B }, { role: 'manager', ...toA })],
      ['in the query', addUser({ company: B }, { role: 'manager' }, { query: toA })],
      ['in the headers', addUser({ company: B }, { role: 'manager' }, { headers: Object.fromEntries(names.flatMap((n) => [[n, A], [`x-${n.toLowerCase()}`, A]])) })],
      ['in all three', addUser({ company: B }, { role: 'manager', ...toA }, { query: toA, headers: toA })],
    ];
    for (const [where, r] of runs) {
      expect.soft(r.status, `company A ${where}: still 201, the names are ignored, not refused (${describeRun(r)})`).toBe(201);
      const sub = newSub(r);
      expect.soft(membersOf(r, sub).map((m) => `${m['sk']} ${m['tenant_id']}`), `company A ${where}: the one Member row is B's`).toEqual([`TENANT#${B} ${B}`]);
      const mentionsA = (r.tables[TENANTS] ?? []).map((x) => JSON.stringify(x)).filter((t) => t.includes(`USER#${sub}`) && t.includes(A));
      expect.soft(mentionsA, `company A ${where}: no item of the company list for the new sub names A`).toEqual([]);
      expect.soft(rows(r, USERS).find((u) => u['PK'] === `USER#${sub}`)?.['tenant_id'], `company A ${where}: the users row is B's`).toBe(B);
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-3 no A Administrator
  test('AC-3 Company B\'s Administrator cannot make a company A Administrator: the new admin\'s Member row is B, and the sign-in trigger, with the safety net set to company A, puts B in the token, never A', async () => {
    once();
    for (const [label, body] of [['role: admin', { role: 'admin' }], ['old roles: [ADMIN]', { roles: ['ADMIN'] }], ['role: admin with every tick', { role: 'admin', permissions: ['perm-recruitment', 'perm-it', 'perm-approve-offers'] }]] as const) {
      const r = addUser({ company: B }, body);
      expect.soft(r.status, `${label}: 201 (${describeRun(r)})`).toBe(201);
      const sub = newSub(r);
      expect.soft(membersOf(r, sub).map((m) => m['tenant_id']), `${label}: the new Administrator's Member row is B`).toEqual([B]);
      const t = preToken(sub, NEW_EMAIL, { tables: r.tables, cognito: r.cognito }, A);
      expect.soft(tokenCompany(t), `${label}: the sign-in trigger (safety net = A) gives the new person company B (${describeRun(t)})`).toBe(B);
      expect.soft(tokenCompany(t), `${label}: never company A`).not.toBe(A);
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-4 order
  test('AC-4 The Member row comes before the groups: AdminCreateUser, then the Member write, then every group, then the users row', async () => {
    once();
    for (const [label, body] of [['role hr_staff with two ticks (three groups)', { role: 'hr_staff', permissions: ['perm-recruitment', 'perm-it'] }], ['old roles [ADMIN, HM]', { roles: ['ADMIN', 'HM'] }]] as const) {
      const r = addUser({ company: A }, body);
      expect.soft(r.status, `${label}: 201 (${describeRun(r)})`).toBe(201);
      const seq = order(r);
      const at = (re: RegExp) => seq.findIndex((x) => re.test(x));
      const all = (re: RegExp) => seq.map((x, i) => (re.test(x) ? i : -1)).filter((i) => i >= 0);
      const create = at(/^cognito AdminCreateUser$/);
      const memberPut = at(new RegExp(`^dynamodb PutItem ${TENANTS}$`));
      const groups = all(/^cognito AdminAddUserToGroup$/);
      const usersPut = at(new RegExp(`^dynamodb PutItem ${USERS}$`));
      expect.soft(groups.length, `${label}: more than one group is added (${seq.join(' > ')})`).toBeGreaterThan(1);
      expect.soft(create >= 0 && memberPut > create, `${label}: the Member write comes after the sign-in is made (${seq.join(' > ')})`).toBe(true);
      expect.soft(groups.every((g) => g > memberPut) && memberPut >= 0, `${label}: no group call before the Member write (${seq.join(' > ')})`).toBe(true);
      expect.soft(usersPut > Math.max(...groups, memberPut), `${label}: the users row comes last (${seq.join(' > ')})`).toBe(true);
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-5 undo
  test('AC-5 A failed Member write deletes only the new sign-in, by its sub: 500 "Failed to create Cognito user", no group, no users row; a failed delete logs ADMIN_CREATE_UNDO_FAILED; no sub in the answer means no delete and ADMIN_CREATE_NO_SUB; no log line holds an address', async () => {
    once();
    const answer = { error: 'Failed to create Cognito user' };
    const memberFails = { service: 'dynamodb', ops: ['PutItem'], tables: [TENANTS], name: 'AccessDeniedException', message: 'User is not authorized to perform: kms:Decrypt' };
    const cases: Array<[string, Run, { deletes: boolean; log?: string }]> = [
      ['the Member write fails', addUser({ company: B }, { role: 'admin' }, { fail: memberFails }), { deletes: true }],
      ['the Member write fails and the delete fails too', addUser({ company: B }, { role: 'admin' }, { fail: memberFails, extra: { cognitoFail: ['AdminDeleteUser'] } }), { deletes: true, log: 'ADMIN_CREATE_UNDO_FAILED' }],
      ['the create answer has no sub', addUser({ company: B }, { role: 'admin' }, { extra: { noSubOnCreate: true } }), { deletes: false, log: 'ADMIN_CREATE_NO_SUB' }],
    ];
    for (const [label, r, want] of cases) {
      expect.soft([r.status, r.body], `${label}: 500 with the route's existing words (${describeRun(r)})`).toEqual([500, answer]);
      const deletes = r.calls.filter((c) => c.service === 'cognito' && c.op === 'AdminDeleteUser');
      if (want.deletes) {
        expect.soft(deletes.map((c) => c.input?.Username), `${label}: exactly one delete, of the sign-in this call made, by its sub`).toEqual([FIRST_NEW_SUB]);
        expect.soft(deletes.every((c) => !String(c.input?.Username).includes('@')), `${label}: never by address`).toBe(true);
      } else {
        expect.soft(deletes.length, `${label}: no delete at all (nothing identifies the sign-in)`).toBe(0);
      }
      expect.soft(cognitoOps(r).filter((o) => o === 'AdminAddUserToGroup'), `${label}: no group is added`).toEqual([]);
      expect.soft(USERS_PUT(r).length, `${label}: no talent-flow-users row is written`).toBe(0);
      expect.soft(rows(r, USERS).some((u) => u['email'] === NEW_EMAIL), `${label}: no talent-flow-users row for the address`).toBe(false);
      expect.soft(added(r), `${label}: nothing new stays in the company list`).toEqual([]);
      if (want.deletes && !want.log) expect.soft(r.cognito.users.some((u) => u.username.toLowerCase() === NEW_EMAIL), `${label}: the new sign-in is gone`).toBe(false);
      if (want.log) expect.soft(r.logs.some((l) => l.includes(want.log!)), `${label}: the log says ${want.log} (${r.logs.join(' | ').slice(0, 400)})`).toBe(true);
      if (label === 'the create answer has no sub') expect.soft(MEMBER_PUT(r).length, `${label}: no Member write`).toBe(0);
      const leaked = ADDRESSES.filter((a) => r.logs.some((l) => l.toLowerCase().includes(a.toLowerCase())));
      expect.soft(leaked, `${label}: no log line holds an address`).toEqual([]);
      // The other people in the pool are untouched.
      for (const who of [CALLER.A, CALLER.B, EXISTING.sub]) expect.soft(r.cognito.users.some((u) => u.sub === who), `${label}: ${who} is still in the pool`).toBe(true);
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-6 nothing for an existing address, refusals
  test('AC-6 Nothing is written for an address that already has a sign-in (409 as today, both texts), and callers who are not Administrators, have no company or send an access token are refused with no Cognito call and no write', async () => {
    once();
    // (a) Cognito already has the address (a person of B, or of A): 409, no Member write, no delete, no group, their rows unchanged.
    for (const [label, owner] of [['a person of company B', B], ['a person of company A', A]] as const) {
      const w = world();
      w.cognito.users.push({ username: NEW_EMAIL, sub: 'sub-already-0009', attributes: { email: NEW_EMAIL }, groups: ['employee'], status: 'CONFIRMED' });
      w.tables[TENANTS]!.push(member('sub-already-0009', owner));
      const r = addUser({ company: A }, { role: 'admin' }, { world: w });
      expect.soft([r.status, r.body], `the address is ${label} in Cognito: 409 as today (${describeRun(r)})`).toEqual([409, { error: 'A Cognito user with this email already exists' }]);
      expect.soft(MEMBER_PUT(r).length, `${label}: no Member write`).toBe(0);
      expect.soft(cognitoOps(r).filter((o) => o === 'AdminDeleteUser' || o === 'AdminAddUserToGroup'), `${label}: no delete, no group`).toEqual([]);
      expect.soft(membersOf(r, 'sub-already-0009').map((m) => m['tenant_id']), `${label}: their Member row is unchanged`).toEqual([owner]);
      expect.soft(r.cognito.users.some((u) => u.sub === 'sub-already-0009'), `${label}: their sign-in is still there`).toBe(true);
    }
    // (b) the users table already has the address (EmailIndex): 409, no Cognito call at all.
    const dup = addUser({ company: B }, { role: 'manager', email: EXISTING.email });
    expect.soft([dup.status, dup.body], `EmailIndex duplicate: 409 as today (${describeRun(dup)})`).toEqual([409, { error: 'A user with this email already exists' }]);
    expect.soft(cognitoOps(dup), 'EmailIndex duplicate: no Cognito call').toEqual([]);
    expect.soft(writes(dup).length, 'EmailIndex duplicate: no write').toBe(0);
    // (c) refused callers.
    for (const [label, caller] of [
      ['an HR person who is not an Administrator', { company: A, groups: ['hr_staff'] }],
      ['a manager', { company: B, groups: ['manager'] }],
      ['an Administrator with no company in the token', { company: null }],
      ['an Administrator sending an access token', { company: A, tokenUse: 'access' as const }],
    ] as const) {
      const r = addUser(caller, { role: 'admin' });
      expect.soft(r.status, `${label}: 403 as today (${describeRun(r)})`).toBe(403);
      expect.soft(cognitoOps(r), `${label}: no Cognito call`).toEqual([]);
      expect.soft(writes(r).length, `${label}: no write`).toBe(0);
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-7 settings
  test('AC-7 Settings: with TENANTS_TABLE missing the function stops at load with the one line "Missing setting TENANTS_TABLE"; Terraform sets it to local.tf_tenants_table; the settings check lists it for adminCreateUser', async () => {
    once();
    const event = { requestContext: { authorizer: { jwt: { claims: { token_use: 'id', 'cognito:groups': '[admin]', tenant_id: A, sub: CALLER.A } } } }, body: JSON.stringify({ ...NEW_PERSON, role: 'manager' }) };
    const r = runFile(FILE.create, event, { unset: ['TENANTS_TABLE'] });
    expect.soft(String(r.error?.message ?? ''), `without TENANTS_TABLE the function does not load (${describeRun(r)})`).toContain('Missing setting TENANTS_TABLE');
    expect.soft(r.logs.filter((l) => /Missing setting/.test(l)), 'one log line, naming the setting').toEqual([expect.stringMatching(/^console\.error Missing setting TENANTS_TABLE\s*$/)]);
    expect.soft(r.calls.filter((c) => c.service !== 'log'), 'no outside call').toEqual([]);
    const ok = runFile(FILE.create, event, {}, settings());
    expect.soft(ok.status, `with every setting it answers (${describeRun(ok)})`).toBe(201);
    // Terraform: the function's settings.
    const fns = blocks(tfFiles(join(REPO, 'talent-flow-infra')), 'resource').filter((b) => b.labels[0] === 'aws_lambda_function' && b.labels[1] === 'admin_create_user');
    expect(fns, 'one adminCreateUser function in talent-flow-infra/').toHaveLength(1);
    const env = settingsOf(fns[0]!);
    expect.soft(env.get('TENANTS_TABLE'), 'TENANTS_TABLE = local.tf_tenants_table').toBe('local.tf_tenants_table');
    expect.soft(env.get('COGNITO_POOL_ID'), 'COGNITO_POOL_ID unchanged').toBe('local.tf_naleko_pool_id');
    // The settings check: adminCreateUser reads TENANTS_TABLE through requireSetting, and the check is clean.
    const check = readFileSync(join(REPO, 'scripts', 'ci', 'check-lambda-settings.py'), 'utf8');
    const entry = /"adminCreateUser"\s*:\s*\(\s*"lambda\/adminCreateUser\/index\.js"\s*,\s*\[([^\]]*)\]\s*\)/.exec(check)?.[1] ?? '';
    expect.soft([...entry.matchAll(/"([A-Z_]+)"/g)].map((m) => m[1]).sort(), 'check-lambda-settings.py lists COGNITO_POOL_ID and TENANTS_TABLE for adminCreateUser').toEqual(['COGNITO_POOL_ID', 'TENANTS_TABLE']);
    const run = spawnSync('python3', [join(REPO, 'scripts', 'ci', 'check-lambda-settings.py')], { cwd: REPO, encoding: 'utf8' });
    expect.soft(run.status, `check-lambda-settings.py passes (${(run.stdout + run.stderr).slice(-600)})`).toBe(0);
    const src = readFileSync(FILE.create, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect.soft(/requireSetting\(\s*['"]TENANTS_TABLE['"]\s*\)/.test(src), 'the function reads TENANTS_TABLE with requireSetting').toBe(true);
    expect.soft(/process\.env(\.TENANTS_TABLE|\[\s*['"]TENANTS_TABLE['"]\s*\])\s*(\|\||\?\?)/.test(src), 'no fallback value for TENANTS_TABLE').toBe(false);
  });

  // ------------------------------------------------------------------------------------------------ AC-8 permissions
  test('AC-8 Permissions, exactly: the adminCreateUser policy only gains PutItem on the tenants table and AdminDeleteUser on the Naleko pool; the role is once in dynamodb_read_role_arns and not in allowed_role_arns; the declaration matches; no table item in Terraform', async () => {
    once();
    const iam = JSON.parse(execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'iam', '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
    const now: string[] = iam.owners['talent-flow-infra/aws_iam_role_policy.admin_create_user']?.lines ?? [];
    const before: string[] = JSON.parse(readFileSync(join(__dirname, 'support', 'nh-406', 'admin-create-user-policy.61dc978.json'), 'utf8')).lines;
    const TENANTS_ARN = 'arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_tenants_table}';
    const POOL_ARN = 'arn:aws:cognito-idp:af-south-1:${var.aws_account_id}:userpool/${local.tf_naleko_pool_id}';
    expect.soft(before.filter((l) => !now.includes(l)), 'nothing is removed or changed in the policy').toEqual([]);
    expect.soft(now.filter((l) => !before.includes(l)).sort(), 'the only new lines: PutItem on the tenants table (no index, no *) and AdminDeleteUser on the Naleko pool').toEqual([
      `Allow cognito-idp:AdminDeleteUser ${POOL_ARN} null`,
      `Allow dynamodb:PutItem ${TENANTS_ARN} null`,
    ].sort());
    expect.soft(now.filter((l) => /tenants/.test(l)), 'the tenants table: PutItem only (no Get, Query, Update or Delete)').toEqual([`Allow dynamodb:PutItem ${TENANTS_ARN} null`]);
    // The key policy: the role is named by ARN once in the read list (BE-18: DynamoDB writes with the table key), never in the encrypt list.
    const kms = stripComments(readFileSync(join(REPO, 'infra', 'kms.tf'), 'utf8'));
    const list = (name: string): string[] => {
      const m = new RegExp(`\\b${name}\\s*=\\s*\\[([\\s\\S]*?)\\]`).exec(kms);
      return (m?.[1] ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    };
    const ROLE_ARN = '"arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-adminCreateUser"';
    expect.soft(list('dynamodb_read_role_arns').filter((x) => /adminCreateUser|admin_create_user/.test(x)), 'dynamodb_read_role_arns names the adminCreateUser role once, by its ARN').toEqual([ROLE_ARN]);
    expect.soft(list('allowed_role_arns').filter((x) => /adminCreateUser|admin_create_user/.test(x)), 'allowed_role_arns does not name it').toEqual([]);
    for (const n of ['cognito_sender_decrypt_role_arns']) expect.soft(list(n).filter((x) => /adminCreateUser/.test(x)), `${n} does not name it`).toEqual([]);
    // Terraform never manages a table row.
    for (const dir of ['infra', 'talent-flow-infra']) {
      const items = blocks(tfFiles(join(REPO, dir)), 'resource').filter((b) => /^aws_dynamodb_table_items?$/.test(b.labels[0]!));
      expect.soft(items.map((b) => `${dir}/${b.labels[0]}.${b.labels[1]}`), `${dir}: no table item`).toEqual([]);
    }
    // The declaration: the card's own, and every guarded change is declared exactly (until the lock is in the base).
    const declared = JSON.parse(readFileSync(join(__dirname, 'allow', 'nh-406.json'), 'utf8')) as { card: string; iam?: Array<{ role: string; line: string }> };
    expect(declared.card, 'allow/nh-406.json is this card\'s declaration').toBe('nh-406');
    expect.soft((declared.iam ?? []).filter((d) => /admin_create_user/.test(d.role)).map((d) => d.line).sort(), 'the declaration lists the two new policy lines').toEqual([
      `Allow cognito-idp:AdminDeleteUser ${POOL_ARN} null`, `Allow dynamodb:PutItem ${TENANTS_ARN} null`,
    ].sort());
    const base = baseCommit();
    if (landedAt(base, 'nh-406.spec.ts')) return;
    const pins = spawnSync(process.execPath, [join(__dirname, 'support', 'pins', 'pins.mjs'), 'check', '--root', REPO], { cwd: REPO, encoding: 'utf8', timeout: 180_000, maxBuffer: 256 * 1024 * 1024 });
    expect.soft(pins.status, `pins.mjs check passes (${(pins.stdout + pins.stderr).slice(-800)})`).toBe(0);
  });

  // ------------------------------------------------------------------------------------------------ AC-9 (before merge) the seed clean-up
  test('AC-9 before merge: the dev seed removes the AC-9 person (its sign-in, users rows and Member rows, found by sub) and nothing else; a users row with no sign-in goes too; a run with nothing to remove ends 0', async () => {
    once();
    test.setTimeout(6 * 60_000);
    const s = (v: string) => ({ S: v });
    const SUB_LIVE = `sub-${AC9_EMAIL}`; // the seed fake gives every sign-in the sub "sub-<username>"
    const SUB_STALE = 'sub-nh406-stale-0001';
    const usersRow = (sub: string, email: string) => ({ PK: s(`USER#${sub}`), SK: s('PROFILE'), GSI1PK: s(`EMAIL#${email}`), GSI1SK: s(`USER#${sub}`), userId: s(sub), email: s(email), tenant_id: s(B) });
    const memberRow = (sub: string, t: string) => ({ pk: s(`USER#${sub}`), sk: s(`TENANT#${t}`), tenant_id: s(t), created_at: s('2026-12-14T08:00:00Z') });
    const keep = {
      users: usersRow('sub-control-0001', 'someone.else@blackhole.postmarkapp.com'),
      member: memberRow('sub-control-0001', B),
      prefs: { pk: s(`USER#${SUB_LIVE}`), sk: s('PREFS'), tenant_id: s(B) },
    };
    const o = runSeed({
      tables: {
        'talent-flow-users': [usersRow(SUB_LIVE, AC9_EMAIL), usersRow(SUB_STALE, AC9_EMAIL), keep.users],
        [SEED_TENANTS]: [memberRow(SUB_LIVE, B), memberRow(SUB_STALE, A), keep.member, keep.prefs],
      },
      cognito: { users: { naleko: { [AC9_EMAIL]: { attrs: { email: AC9_EMAIL }, groups: ['hr_staff'], password: null } } } },
    });
    expect(o.code, `the seed ends 0 (${o.stderr.slice(-600)})`).toBe(0);
    expect.soft(Object.keys(o.cognito.users.naleko).includes(AC9_EMAIL), 'the AC-9 sign-in is deleted from the Naleko pool').toBe(false);
    const has = (table: string, pred: (r: any) => boolean) => (o.tables[table] ?? []).some(pred);
    for (const sub of [SUB_LIVE, SUB_STALE]) {
      expect.soft(has('talent-flow-users', (r) => r.PK?.S === `USER#${sub}`), `the users row of ${sub} is deleted`).toBe(false);
      expect.soft(has(SEED_TENANTS, (r) => r.pk?.S === `USER#${sub}` && String(r.sk?.S).startsWith('TENANT#')), `the Member row of ${sub} is deleted`).toBe(false);
    }
    expect.soft(has('talent-flow-users', (r) => r.PK?.S === 'USER#sub-control-0001'), 'another person\'s users row stays').toBe(true);
    expect.soft(has(SEED_TENANTS, (r) => r.pk?.S === 'USER#sub-control-0001'), 'another person\'s Member row stays').toBe(true);
    expect.soft(has(SEED_TENANTS, (r) => r.pk?.S === `USER#${SUB_LIVE}` && r.sk?.S === 'PREFS'), 'a row of the same sub that is not a Member row stays').toBe(true);
    const deletedUsers = o.calls.filter((c: any) => c.service === 'cognito-idp' && c.op === 'admin_delete_user').map((c: any) => c.username);
    expect.soft(deletedUsers, 'the only sign-in the seed deletes is the AC-9 one, by its exact address').toEqual([AC9_EMAIL]);
    const delUsers = o.calls.filter((c: any) => c.op === 'DeleteItem' && c.table === 'talent-flow-users').map((c: any) => `${c.key?.PK?.S} ${c.key?.SK?.S}`).sort();
    expect.soft(delUsers, 'users rows are deleted by their key (PK USER#<sub>, SK PROFILE), only the AC-9 ones').toEqual([`USER#${SUB_LIVE} PROFILE`, `USER#${SUB_STALE} PROFILE`].sort());
    const text = `${o.stdout}\n${o.stderr}`;
    expect.soft(text.includes(AC9_EMAIL), 'the seed prints no address').toBe(false);

    // Only a users row left (no sign-in): it is still found by the EmailIndex and deleted, with its Member row.
    const stale = runSeed({ tables: { 'talent-flow-users': [usersRow(SUB_STALE, AC9_EMAIL)], [SEED_TENANTS]: [memberRow(SUB_STALE, B)] } });
    expect(stale.code, `the seed ends 0 (${stale.stderr.slice(-600)})`).toBe(0);
    expect.soft((stale.tables['talent-flow-users'] ?? []).some((r: any) => r.PK?.S === `USER#${SUB_STALE}`), 'a users row with no sign-in is deleted').toBe(false);
    expect.soft((stale.tables[SEED_TENANTS] ?? []).some((r: any) => r.pk?.S === `USER#${SUB_STALE}` && String(r.sk?.S).startsWith('TENANT#')), 'and its Member row').toBe(false);
    expect.soft(stale.calls.filter((c: any) => c.op === 'admin_delete_user'), 'no sign-in to delete: no delete call').toEqual([]);

    // Nothing to remove: the seed ends 0 and deletes no sign-in.
    const none = runSeed({});
    expect(none.code, `with nothing to remove the seed ends 0 (${none.stderr.slice(-600)})`).toBe(0);
    expect.soft(none.calls.filter((c: any) => c.op === 'admin_delete_user'), 'with nothing to remove no sign-in is deleted').toEqual([]);
  });

  // ------------------------------------------------------------------------------------------------ AC-9 dev
  test('AC-9 @pepla-dev The person company B\'s Administrator adds as HR is in company B\'s HR partners list and not in company A\'s', async ({ page }, testInfo) => {
    test.skip(!ON_DEV, 'Runs on pepla-dev only: a new write on the encrypted company list, a new key line and a new Cognito permission.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once, at one width.');
    test.setTimeout(6 * 60_000);
    const env = (k: string): string => process.env[k] ?? '';
    const logins = {
      adminB: { email: env('E2E_ADMIN_B_EMAIL'), password: env('E2E_ADMIN_B_PASSWORD') },
      hrB: { email: env('E2E_HR_B_EMAIL'), password: env('E2E_HR_B_PASSWORD') },
      hrA: { email: env('E2E_HR_EMAIL'), password: env('E2E_HR_PASSWORD') },
    };
    for (const [k, v] of Object.entries(logins)) expect(v.email && v.password, `the ${k} login is loaded (load-e2e-logins.py)`).toBeTruthy();
    const { devEnv } = await import('./support/ten-02/dev');
    const { api, clientId, region } = devEnv();
    const appEnv = readFileSync(join(REPO, 'pepla-web', 'src', 'environments', 'environment.ts'), 'utf8');
    const tfApi = (/talentFlowApiUrl\s*:\s*['"`]([^'"`]+)['"`]/.exec(appEnv)?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
    expect(tfApi, 'pepla-web\'s talentFlowApiUrl points at pepla-dev\'s TalentFlow API').toMatch(/^https:\/\/[^/]+\.execute-api\./);
    const tokenOf = async (l: { email: string; password: string }): Promise<string> => {
      const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
        data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: l.email, PASSWORD: l.password } }),
      });
      expect(r.status(), `${l.email.split('@')[0]} signs in at Cognito`).toBe(200);
      return ((await r.json()) as any).AuthenticationResult.IdToken as string;
    };
    const t = { adminB: await tokenOf(logins.adminB), hrB: await tokenOf(logins.hrB), hrA: await tokenOf(logins.hrA) };
    const company = (jwt: string): string => String(JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8'))['tenant_id'] ?? '');
    expect(company(t.adminB), 'admin-b carries a company').toMatch(ID);
    expect(company(t.adminB), 'admin-b and hr-b are in the same company (B)').toBe(company(t.hrB));
    expect(company(t.hrA), 'hr (A) is in another company').not.toBe(company(t.hrB));

    const created = await page.request.post(`${tfApi}/v1/admin/users`, {
      headers: { Authorization: `Bearer ${t.adminB}`, 'content-type': 'application/json' },
      data: JSON.stringify({ email: AC9_EMAIL, givenName: 'Nhfour', familyName: 'Zerosix', role: 'hr_staff' }),
    });
    const createdText = await created.text();
    expect(created.status(), `company B's Administrator adds the person: 201 (the seed removed them before this run) (${createdText.slice(0, 300)})`).toBe(201);

    const partners = async (jwt: string): Promise<string[]> => {
      const r = await page.request.get(`${api}/v1/hr-partners`, { headers: { Authorization: `Bearer ${jwt}` } });
      expect(r.status(), 'GET /v1/hr-partners answers 200').toBe(200);
      return (((await r.json()) as any)?.items ?? []).map((i: any) => String(i.email ?? '').toLowerCase());
    };
    expect.soft(await partners(t.hrB), 'company B\'s HR partners list holds the new person').toContain(AC9_EMAIL);
    expect.soft(await partners(t.hrA), 'company A\'s HR partners list does not').not.toContain(AC9_EMAIL);
  });
});

function landedAt(base: string, file: string): boolean {
  try { execFileSync('git', ['cat-file', '-e', `${base}:pepla-web/e2e/acceptance/${file}`], { cwd: REPO, stdio: 'pipe' }); return true; } catch { return false; }
}
function baseCommit(): string {
  const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe' }).trim();
  for (const ref of ['origin/develop', 'develop']) { try { return git('merge-base', 'HEAD', ref); } catch { /* next */ } }
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    try { git('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { git('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? git('rev-parse', 'HEAD')); }
    try { return git('rev-parse', 'HEAD^1'); } catch { /* none */ }
  }
  throw new Error('develop is not known (git merge-base HEAD origin/develop): no base');
}
