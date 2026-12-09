import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { baseCommit } from './support/rec-06.2/terraform';
import {
  FN, GONE_BLOCKS, LAMBDA_DIR, LOG_GROUP_LINE, PATH, ROLE_ARN, ROOT, ROUTE, TF, blockMap, filesUnder, listOf, moduleBody, stackAt, stackNow,
  terraformMentions, textAt,
} from './support/nh-261-b/removal';

/**
 * NH-261 step B · Take the public employee lookup away for good (red). Spec: /mnt/project-files/onboarding-cards/specs/NH-261.md
 * (D-261.3 remove it all, D-261.4 keep the log group). Notes: cards/nh-261-b.md. Kit: onboarding-cards/nh-261-b/.
 *
 * AC-1, AC-4, AC-5 (state part) and AC-6 read the tree as it is. AC-2, AC-3 and the "nothing else moved" parts of AC-5 and AC-6 judge the
 * change's own diff (base = merge-base with develop, REC-06.2's rule), and run only on the change that removes the lookup: when the base has
 * no lambda/lookupEmployeeEmail/ the removal has already landed and a later card may change these files (standing list line 14). Nothing
 * here runs Terraform or calls AWS. Each no-backend test runs once, at 1280: nothing here has a screen width. AC-7 is the one dev test.
 *
 * Expected red before the build: AC-1 to AC-5 and AC-7. AC-6 passes today and is a guard.
 *
 * Pinned by the test writer where the spec is silent (cards/nh-261-b.md):
 *  - T-261b.1 AC-1 reads every file under infra/ and talent-flow-infra/ (modules, tfvars and templates too), not only *.tf.
 *  - T-261b.2 AC-2 compares top-level blocks of both stacks, module folders included, as text without comments or spaces; comment-only
 *    changes are allowed.
 *  - T-261b.3 AC-4 reads lambda/, mcp/, pepla-web/src, hr-portal/src, scripts/ and .github/workflows for the path or the Lambda's name
 *    (the kept log-group lines of infra/cloudwatch.tf are Terraform, AC-1).
 *  - T-261b.4 AC-7: "API Gateway's own 404" is status 404 with a JSON body that has a `message` and no `error` key; the old Lambda answered
 *    exactly {"error":"Not found"}. The `aws lambda get-function` part of the spec's AC-7 is for the final check with the look-only login.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const node = (args: string[], cwd: string, timeout = 120_000) => {
  const r = spawnSync(process.execPath, args, { cwd, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
};
/** The base of this change, and whether the change is the one that removes the lookup (the base still has the Lambda). */
function removingChange(): string {
  const base = baseCommit();
  test.skip(textAt(base, `lambda/${FN}/index.mjs`) === null, 'judged on the change that removes the lookup: at this base it is already gone');
  return base;
}
const yaml = () => require('js-yaml');
const publicList = (src: string): string[] | null => {
  const m = /const\s+PUBLIC\s*=\s*\[([^\]]*)\]/.exec(src);
  return m ? [...m[1]!.matchAll(/'([^']*)'|"([^"]*)"/g)].map((x) => x[1] ?? x[2]!) : null;
};
/** Every operationId of a parsed OpenAPI file. */
const operationIds = (doc: any): string[] =>
  Object.values(doc?.paths ?? {}).flatMap((p: any) => Object.values(p ?? {}).map((o: any) => o?.operationId).filter(Boolean)) as string[];

test.describe('NH-261 step B · The public employee lookup is gone', () => {
  test.describe.configure({ timeout: 180_000 });

  test('AC-1 No Terraform is left for it: no file under infra/ or talent-flow-infra/ names lookup_employee_email, lookupEmployeeEmail or the route, except the two kept log-group lines of infra/cloudwatch.tf', async ({}, testInfo) => {
    once(testInfo.project.name);
    expect.soft(terraformMentions(), 'nothing in either stack names the lookup (D-261.4 log-group lines aside)').toEqual([]);
    // No route key for it, however it is written (a variable, a for_each, another stack).
    const routeKeys = ['infra', 'talent-flow-infra'].flatMap((s) => filesUnder(s)).filter((f) => !/\.(zip|png|jpg)$/.test(f))
      .filter((f) => /GET\s+\/v1\/employees\/lookup\b/.test(read(f)));
    expect.soft(routeKeys, 'no file holds a GET /v1/employees/lookup route key').toEqual([]);
  });

  test('AC-2 Only these deletes, nothing added: compared with the base, exactly the six lookup_employee_email blocks are gone; no block is added, renamed or moved; no moved, removed or table-item block; every other block is as it was, apart from the three lists of AC-3', async ({}, testInfo) => {
    once(testInfo.project.name);
    const base = removingChange();
    for (const stack of ['infra', 'talent-flow-infra']) {
      const was = blockMap(stackAt(base, stack));
      const is = blockMap(stackNow(stack));
      const gone = [...was.keys()].filter((k) => !is.has(k)).sort();
      const added = [...is.keys()].filter((k) => !was.has(k)).sort();
      expect.soft(gone, `${stack}: the blocks that are gone`).toEqual(stack === 'infra' ? GONE_BLOCKS : []);
      expect.soft(added, `${stack}: no block is added or renamed`).toEqual([]);
      const LISTS = stack === 'infra' ? ['module.kms_pii', 'module.alarms', 'module.dashboards'] : [];
      const changed = [...is.keys()].filter((k) => was.has(k) && was.get(k) !== is.get(k) && !LISTS.includes(k));
      expect.soft(changed, `${stack}: every other block is unchanged (comments and spaces aside)`).toEqual([]);
      expect.soft([...is.keys()].filter((k) => /(^|[:.])(moved|removed)(\.|#|$)/.test(k)).filter((k) => !was.has(k)), `${stack}: no new moved or removed block`).toEqual([]);
      expect.soft([...is.keys()].filter((k) => k.includes('resource.aws_dynamodb_table_item.')), `${stack}: no table item`).toEqual([]);
    }
  });

  test('AC-3 The lists lose one line each and nothing else moves: kms_pii allowed_role_arns loses only the lookup role, its read list is unchanged; alarms and dashboards lose only "lookupEmployeeEmail"; infra/cloudwatch.tf is unchanged (the log group stays)', async ({}, testInfo) => {
    once(testInfo.project.name);
    const base = removingChange();
    const was = stackAt(base, 'infra');
    const is = stackNow('infra');
    // kms_pii: allowed_role_arns loses exactly the one entry, in place; every other attribute (the read list included) is unchanged.
    const kWas = moduleBody(was, 'kms_pii');
    const kNow = moduleBody(is, 'kms_pii');
    expect(kWas && kNow, 'module kms_pii is there at the base and now').toBeTruthy();
    const aWas = listOf(kWas!.body, 'allowed_role_arns') ?? [];
    const aNow = listOf(kNow!.body, 'allowed_role_arns') ?? [];
    expect.soft(aWas.filter((e) => e === ROLE_ARN).length, 'the base held the lookup role once on allowed_role_arns').toBe(1);
    expect.soft(aNow, 'allowed_role_arns is the base\'s list without the lookup role, same order').toEqual(aWas.filter((e) => e !== ROLE_ARN));
    for (const list of ['dynamodb_read_role_arns', 'cognito_sender_decrypt_role_arns']) {
      expect.soft(listOf(kNow!.body, list), `kms_pii ${list} is unchanged`).toEqual(listOf(kWas!.body, list));
    }
    const kmsRest = (body: string) => body.replace(/(^|\n)\s*allowed_role_arns\s*=\s*\[[\s\S]*?\n\s*\]/, '$1').replace(/\s+/g, '');
    expect.soft(kmsRest(kNow!.body), 'kms_pii: nothing but allowed_role_arns changes').toBe(kmsRest(kWas!.body));
    // alarms and dashboards: the Lambda list loses exactly "lookupEmployeeEmail", in place; nothing else in the module moves.
    for (const name of ['alarms', 'dashboards']) {
      const w = moduleBody(was, name);
      const n = moduleBody(is, name);
      expect(w && n, `module ${name} is there at the base and now`).toBeTruthy();
      const attr = /(^|\n)\s*([A-Za-z_]+)\s*=\s*\[[^\]]*"lookupEmployeeEmail"/.exec(w!.body)?.[2];
      expect(attr, `module ${name}: the base lists "lookupEmployeeEmail"`).toBeTruthy();
      const lw = listOf(w!.body, attr!) ?? [];
      expect.soft(listOf(n!.body, attr!), `module ${name} ${attr}: the base's list without "lookupEmployeeEmail", same order`).toEqual(lw.filter((e) => e !== `"${FN}"`));
      const rest = (b: string) => b.replace(new RegExp(`(^|\\n)\\s*${attr}\\s*=\\s*\\[[\\s\\S]*?\\n\\s*\\]`), '$1').replace(/\s+/g, '');
      expect.soft(rest(n!.body), `module ${name}: nothing but ${attr} changes`).toBe(rest(w!.body));
    }
    // D-261.4: the log group stays; cloudwatch.tf is the base's, comments and all.
    expect.soft(is.get('infra/cloudwatch.tf') === was.get('infra/cloudwatch.tf'), 'infra/cloudwatch.tf is unchanged').toBe(true);
    expect.soft((is.get('infra/cloudwatch.tf') ?? '').split('\n').filter((l) => LOG_GROUP_LINE.test(l)).length, 'both log-group lines are still there').toBe(2);
  });

  test('AC-4 The code is gone: no lambda/lookupEmployeeEmail/, nothing builds or deploys it, and no file in lambda/, mcp/, pepla-web/src (generated API types included), hr-portal/src, scripts/ or the workflows names the path or the Lambda', async ({}, testInfo) => {
    once(testInfo.project.name);
    expect.soft(existsSync(LAMBDA_DIR), 'lambda/lookupEmployeeEmail/ does not exist').toBe(false);
    const hits: string[] = [];
    for (const dir of ['lambda', 'mcp', 'pepla-web/src', 'hr-portal/src', 'scripts', '.github/workflows']) {
      for (const f of filesUnder(dir)) {
        if (/\.(png|jpg|jpeg|gif|webp|zip|ico|woff2?|mp4|pdf)$/i.test(f)) continue;
        if (f.startsWith('scripts/ci/permission-fixtures/')) continue; // frozen snapshots of older trees, read by the permission check's own tests
        const t = read(f);
        if (t.includes('employees/lookup') || t.includes(FN) || t.includes(TF)) hits.push(f);
      }
    }
    expect.soft(hits, 'no file names /v1/employees/lookup, lookupEmployeeEmail or lookup_employee_email').toEqual([]);
  });

  test('AC-5 The API description matches: the path is in neither api/openapi.yaml nor lambda/serveDocs/spec.yaml, nothing else in them changes, the committed openapi.d.ts is what npm run api:types makes, the route check passes and PUBLIC loses only the route', async ({}, testInfo) => {
    once(testInfo.project.name);
    const Y = yaml();
    const files = ['api/openapi.yaml', 'lambda/serveDocs/spec.yaml'];
    for (const f of files) {
      const doc = Y.load(read(f));
      expect.soft(Object.keys(doc?.paths ?? {}), `${f}: no ${PATH}`).not.toContain(PATH);
      expect.soft(operationIds(doc), `${f}: no operation lookupEmployeeEmail`).not.toContain(FN);
    }
    const routes = node([join(ROOT, 'scripts', 'ci', 'routes-match-openapi.mjs')], ROOT);
    expect.soft(routes.code, `scripts/ci/routes-match-openapi.mjs passes (${routes.out.slice(-400)})`).toBe(0);
    expect.soft(publicList(read('scripts/ci/routes-match-openapi.mjs')), 'PUBLIC no longer holds the route').not.toContain(ROUTE);
    const dir = mkdtempSync(join(tmpdir(), 'nh-261-b-types-'));
    try {
      const out = join(dir, 'openapi.d.ts');
      const gen = node([join(ROOT, 'pepla-web', 'node_modules', 'openapi-typescript', 'bin', 'cli.js'), '../api/openapi.yaml', '-o', out], join(ROOT, 'pepla-web'));
      expect(gen.code, `openapi-typescript ran (${gen.out.slice(-400)})`).toBe(0);
      expect.soft(read('pepla-web/src/app/core/api/openapi.d.ts') === readFileSync(out, 'utf8'), 'the committed openapi.d.ts equals npm run api:types').toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    // Judged on the removing change only: apart from the one path, both files and PUBLIC are the base's.
    const base = removingChange();
    for (const f of files) {
      const was = Y.load(textAt(base, f) ?? '{}');
      const now = Y.load(read(f));
      expect.soft(Boolean(was?.paths?.[PATH]), `${f}: the base had ${PATH}`).toBe(true);
      const strip = (d: any) => { const x = structuredClone(d); delete x?.paths?.[PATH]; return x; };
      expect.soft(JSON.stringify(now) === JSON.stringify(strip(was)), `${f}: apart from ${PATH}, every path, operation and component is the base's`).toBe(true);
    }
    const pWas = publicList(textAt(base, 'scripts/ci/routes-match-openapi.mjs') ?? '') ?? [];
    expect.soft(publicList(read('scripts/ci/routes-match-openapi.mjs')), 'PUBLIC is the base\'s list without the route, same order').toEqual(pWas.filter((r) => r !== ROUTE));
  });

  test('AC-6 Tenancy lists stay honest: lambda/shared/tenant-retrofit.json does not name the lookup and this change leaves it as it was; the tenancy check (lambda/shared tenant.test.mjs) passes', async ({}, testInfo) => {
    once(testInfo.project.name);
    const retrofit = JSON.parse(read('lambda/shared/tenant-retrofit.json'));
    expect.soft(Array.isArray(retrofit), 'tenant-retrofit.json is a list').toBe(true);
    expect.soft(retrofit, 'tenant-retrofit.json does not name the lookup').not.toContain(FN);
    const tt = node(['--test', 'tenant.test.mjs'], join(ROOT, 'lambda', 'shared'));
    expect.soft(tt.code, `lambda/shared tenant.test.mjs passes (${tt.out.slice(-400)})`).toBe(0);
    const base = baseCommit();
    if (textAt(base, `lambda/${FN}/index.mjs`) !== null) {
      expect.soft(read('lambda/shared/tenant-retrofit.json') === textAt(base, 'lambda/shared/tenant-retrofit.json'), 'this change leaves tenant-retrofit.json as it was').toBe(true);
    }
  });

  test('AC-7 On pepla-dev: GET /v1/employees/lookup answers API Gateway\'s own 404 to a stranger, to company B\'s HR and to company A\'s HR, with no @ and no word email @pepla-dev', async ({ page }, testInfo) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers the files in AC-1 to AC-6.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'pepla-dev: once, at one width.');
    const env = (k: string) => process.env[k] ?? '';
    const logins = { hrA: { email: env('E2E_HR_EMAIL'), password: env('E2E_HR_PASSWORD') }, hrB: { email: env('E2E_HR_B_EMAIL'), password: env('E2E_HR_B_PASSWORD') } };
    for (const [who, l] of Object.entries(logins)) expect(Boolean(l.email && l.password), `the ${who} test login is set`).toBe(true);
    const { devEnv } = await import('./support/ten-02/dev');
    const { api, region, clientId } = devEnv();
    const signIn = async (l: { email: string; password: string }) => {
      const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
        data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: l.email, PASSWORD: l.password } }),
      });
      expect(r.status(), 'signs in at Cognito').toBe(200);
      return ((await r.json()) as any).AuthenticationResult.IdToken as string;
    };
    const [hrA, hrB] = await Promise.all([signIn(logins.hrA), signIn(logins.hrB)]);
    // The seeded dev test employee (scripts/ci/seed-dev.py) and the first legacy id.
    const ids = ['E2E-EMP-0001', 'EMP-0000001'];
    const callers: [string, string | undefined][] = [['no sign-in', undefined], ["company B's HR", hrB], ["company A's HR", hrA]];
    for (const id of ids) {
      for (const [who, token] of callers) {
        const r = await page.request.get(`${api}${PATH}?employeeId=${encodeURIComponent(id)}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
        const text = await r.text();
        const safe = text.includes('@') ? `<${text.length} chars, holds an @>` : text.slice(0, 80);
        expect.soft(r.status(), `${id}, ${who}: 404 (${safe})`).toBe(404);
        expect.soft(text.includes('@'), `${id}, ${who}: no @ in the answer`).toBe(false);
        expect.soft(/email/i.test(text), `${id}, ${who}: no word email in the answer (${safe})`).toBe(false);
        let body: any = null;
        try { body = JSON.parse(text); } catch { /* checked below */ }
        expect.soft(body !== null && typeof body === 'object' && 'message' in body && !('error' in body), `${id}, ${who}: API Gateway's own answer, not the old Lambda's {"error":"Not found"} (${safe})`).toBe(true);
      }
    }
  });
});
