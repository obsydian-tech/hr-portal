import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { devEnv } from './support/ten-02/dev';
import { attributes, blocks, stripComments, tfFiles } from './support/infra-harness';
import { nested, inside, settingsOf, tfvar } from './support/ten-01/tf';
import { stripJs } from './support/ten-01/retrofit';
import { PRE_TOKEN, TENANTS_TABLE, logLines, preTokenEvent, row, runHandler as runNaleko, runHelper, type Row, type Run } from './support/ten-01/lambda-harness';
import { runHandler as runTalentFlow } from './support/ten-03/lambda-harness';
import { ask, describe, statusOf, bodyOf, calls as callsOf } from './support/ten-03/world';
import {
  A as DEV_A, B as DEV_B, C as DEV_C, clone, login, memberRows, runLoader, runSeed, subOf, tenantRows, warnings,
} from './support/nh-389/world';
import { A, B, NALEKO_POOL, PEOPLE, REPO, TF_POOL, TENANTS, count, member, pending, tool, user, world, writes, type PoolUser, type ToolRun } from './support/nh-390-b/world';

/**
 * NH-390 step B (MT-04) · "No company means first company" switched off (Jira NH-390, red, step B of two). Lock acceptance-lock/nh-390-b.
 * Spec: onboarding-cards/specs/NH-390.md, "Step B". Card notes (the contract, and what the builder must know): cards/nh-390-b.md.
 *
 * AC-B1..B2, B4..B6 run the real code (the two sign-in triggers, the shared helpers, the check tool) against a fake AWS, or read Terraform as text:
 * no browser, no AWS, no AI. AC-B3 runs scripts/ci/seed-dev.py and load-e2e-logins.py in python against nh-389's fake boto3 (it remembers users, groups,
 * secrets and rows). AC-B7 is the one dev test (@pepla-dev): the deployed trigger, a real sign-in.
 */

const once = (): void => {
  test.skip(ON_DEV, 'Runs before merge: it runs code against a fake AWS or reads files.');
  test.skip(test.info().project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

const NALEKO_TRIGGER = join(REPO, 'lambda', 'tenantPreToken', 'index.mjs');
const TF_TRIGGER = join(REPO, 'lambda', 'talentFlowPreTokenTrigger', 'index.js');
const INFRA = join(REPO, 'infra');
const TF_INFRA = join(REPO, 'talent-flow-infra');
const ID = /^ten_[0-9a-z]{26}$/;
const MALFORMED = ['ten_01JD3K9Q7W2X5V8B4N6M0H1CAA', 'ten_01jd3k9q7w2x5v8b4n6m0h1ca', 'ten_01jd3k9q7w2x5v8b4n6m0h1caaa', 'DEFAULT', ' ten_01jd3k9q7w2x5v8b4n6m0h1caa', 'ten_01jd3k9q7w2x5v8b4n6m0h1caa\n'];
const GOOD = 'ten_01jd3k9q7w2x5v8b4n6m0h1caa';
const SUB = '7c1e9a52-3b4d-4f6a-8e21-0d9b5c3a7f10';
const EMAIL = 'thandeka.mokoena@kestrel-foods.co.za';
const TA = 'ten_01jd3k9q7w2x5v8b4n6m0h1caa';
const TB = 'ten_01jd3k9q7w2x5v8b4n6m0h1cbb';

// ------------------------------------------------------------------------------------------------ AC-B1 both triggers

type Which = 'tenantPreToken' | 'talentFlowPreTokenTrigger';
const WHICH: Which[] = ['tenantPreToken', 'talentFlowPreTokenTrigger'];
const mem = (sub: string, tenant: string): Row => row({ pk: `USER#${sub}`, sk: `TENANT#${tenant}`, tenant_id: tenant, created_at: '2026-11-16T08:00:00.000Z' });
const co = (tenant: string, name: string): Row => row({ pk: `TENANT#${tenant}`, sk: 'PROFILE', tenant_id: tenant, name, status: 'ACTIVE', country: 'ZA', created_at: '2026-11-16T08:00:00.000Z' });
const NOISE: Row[] = [co(TA, 'Founding client'), co(TB, 'Kestrel Foods'), mem('someone-else', TB), row({ pk: `USER#${SUB}`, sk: 'PREFS', tenant_id: TB, theme: 'light' })];
const pendingRow = (email: string, tenant: string): Row => row({ pk: `MIGRATE#${email}`, sk: `TENANT#${tenant}`, tenant_id: tenant, legacy_user_id: 'tf-old-id', expires_at: Math.floor(Date.now() / 1000) + 86400 });

type Fire = { members?: Row[]; extra?: Row[]; fallback?: string | null; legacy?: string | null; fail?: boolean; attacker?: boolean };
/** One sign-in through one trigger, once, in a fresh process. `fallback` is the value of SIGN_IN_FALLBACK_TENANT_ID (null: the setting is not there). */
function fire(which: Which, o: Fire): Run {
  const env: Record<string, string | undefined> = { TENANTS_TABLE: TENANTS_TABLE };
  if (o.fallback !== null && o.fallback !== undefined) env['SIGN_IN_FALLBACK_TENANT_ID'] = o.fallback;
  if (o.legacy !== null && o.legacy !== undefined) env['LEGACY_TENANT_ID'] = o.legacy;
  const opts = { tables: { [TENANTS_TABLE]: [...NOISE, ...(o.members ?? []), ...(o.extra ?? [])] }, env, ...(o.fail ? { fail: { service: 'dynamodb' as const, message: 'ProvisionedThroughputExceededException: Rate of requests exceeds the allowed throughput' } } : {}) };
  if (which === 'tenantPreToken') {
    const event = preTokenEvent({ sub: SUB, email: EMAIL, groups: ['hr_staff'], ...(o.attacker ? { extraAttributes: { 'custom:tenant_id': TB, tenant_id: TB }, clientMetadata: { tenant_id: TB, tenantId: TB } } : {}) });
    return runNaleko(PRE_TOKEN, event, opts);
  }
  const event = {
    version: '1', triggerSource: 'TokenGeneration_Authentication', region: 'af-south-1', userPoolId: 'af-south-1_Nh390bTf', userName: SUB,
    callerContext: { awsSdkVersion: 'x', clientId: 'nh390b' },
    request: { userAttributes: { sub: SUB, email: EMAIL, email_verified: 'true', ...(o.attacker ? { 'custom:tenant_id': TB, tenant_id: TB } : {}) }, groupConfiguration: { groupsToOverride: ['TalentFlowAdmin'], iamRolesToOverride: [], preferredRole: null }, ...(o.attacker ? { clientMetadata: { tenant_id: TB, tenantId: TB } } : {}) },
    response: {},
  };
  return runTalentFlow(TF_TRIGGER, event, opts);
}
/** Every company id the answer puts on a token (either trigger, either answer shape). */
function claimsOf(run: Run): string[] {
  const o = run.response?.response ?? {};
  return [o.claimsOverrideDetails?.claimsToAddOrOverride?.tenant_id, o.claimsAndScopeOverrideDetails?.idTokenGeneration?.claimsToAddOrOverride?.tenant_id, o.claimsAndScopeOverrideDetails?.accessTokenGeneration?.claimsToAddOrOverride?.tenant_id].filter((x) => x !== undefined) as string[];
}
const skipped = (run: Run, reason: string): boolean => logLines(run.calls).some((l) => l.includes('Tenant claim skipped') && l.includes(SUB) && new RegExp(`\\b${reason}\\b`).test(l));

test.describe('NH-390 step B · "No company means first company" switched off', () => {
  test('AC-B1 Both sign-in triggers read only SIGN_IN_FALLBACK_TENANT_ID: set, a sign-in with no Member row gets that company as today; empty or missing, it gets none', async () => {
    once();
    test.setTimeout(5 * 60_000);
    for (const which of WHICH) {
      const w = which;
      // (a) set: no Member row, no pending row: that company, whatever the person or the client sends.
      for (const attacker of [false, true]) {
        const r = fire(w, { fallback: TA, attacker });
        expect.soft(r.error, `${w} (a): never throws`).toBeUndefined();
        expect.soft([...new Set(claimsOf(r))], `${w} (a) no Member row, setting = A${attacker ? ', attributes and client metadata say B' : ''}: company A`).toEqual([TA]);
      }
      // (b) empty, missing, or not a company id: no company at all, and the skip is logged with reason none.
      for (const fb of [null, '', ...MALFORMED]) {
        const what = `${w} (b) no Member row, setting ${fb === null ? 'missing' : JSON.stringify(fb)}`;
        const r = fire(w, { fallback: fb });
        expect.soft(r.error, `${what}: never throws`).toBeUndefined();
        expect.soft(claimsOf(r), `${what}: no company claim`).toEqual([]);
        expect.soft(skipped(r, 'none'), `${what}: logs "Tenant claim skipped" with the sub and reason none (${JSON.stringify(logLines(r.calls))})`).toBe(true);
      }
      // (c) LEGACY_TENANT_ID is not read any more: set to A, with the new setting missing or empty, there is still no company; the new setting wins when both are set.
      for (const fb of [null, '']) {
        const r = fire(w, { legacy: TA, fallback: fb });
        expect.soft(claimsOf(r), `${w} (c) LEGACY_TENANT_ID = A, new setting ${fb === null ? 'missing' : 'empty'}: no company claim`).toEqual([]);
      }
      const both = fire(w, { legacy: TA, fallback: TB });
      expect.soft([...new Set(claimsOf(both))], `${w} (c) LEGACY_TENANT_ID = A and the new setting = B: B`).toEqual([TB]);
      // (d) one Member row: that row's company, with the setting set, empty or missing.
      for (const fb of [TA, '', null]) {
        const r = fire(w, { members: [mem(SUB, TB)], fallback: fb });
        expect.soft([...new Set(claimsOf(r))], `${w} (d) one Member row for B, setting ${fb === null ? 'missing' : JSON.stringify(fb)}: company B`).toEqual([TB]);
      }
      // (e) several rows: none, even with the setting set (reason several). A failing read: none.
      const several = fire(w, { members: [mem(SUB, TA), mem(SUB, TB)], fallback: TA });
      expect.soft(claimsOf(several), `${w} (e) two Member rows: no company claim`).toEqual([]);
      expect.soft(skipped(several, 'several'), `${w} (e) two Member rows: reason several is logged`).toBe(true);
      const failing = fire(w, { members: [mem(SUB, TA)], fallback: TA, fail: true });
      expect.soft(failing.error, `${w} (e) a failing read: never throws`).toBeUndefined();
      expect.soft(claimsOf(failing), `${w} (e) a failing read: no company claim`).toEqual([]);
    }
    // (f) the Naleko trigger's pending move row still places a moving person, with the setting empty or missing, and wins over the setting when set.
    for (const fb of [null, '', TA]) {
      const r = fire('tenantPreToken', { extra: [pendingRow(EMAIL, TB)], fallback: fb });
      expect.soft([...new Set(claimsOf(r))], `tenantPreToken (f) a live pending row for B, setting ${fb === null ? 'missing' : JSON.stringify(fb)}: company B`).toEqual([TB]);
    }
    // (g) the source: neither trigger names LEGACY_TENANT_ID any more, and each names the new setting.
    for (const file of [NALEKO_TRIGGER, TF_TRIGGER]) {
      const code = stripJs(readFileSync(file, 'utf8'));
      expect(code, `${file.replace(REPO + '/', '')} does not read LEGACY_TENANT_ID`).not.toContain('LEGACY_TENANT_ID');
      expect(code, `${file.replace(REPO + '/', '')} reads SIGN_IN_FALLBACK_TENANT_ID`).toContain('SIGN_IN_FALLBACK_TENANT_ID');
    }
  });

  // ---------------------------------------------------------------------------------------------- AC-B2 Terraform

  test('AC-B2 Terraform: the new variable exists in both folders, defaults to today\'s value there, takes empty or a company id only, and infra/env/dev.tfvars empties it; the other legacy settings are untouched', async () => {
    once();
    const variable = (dir: string) => {
      const found = blocks(tfFiles(dir), 'variable').filter((b) => b.labels[0] === 'sign_in_fallback_tenant_id');
      expect(found, `${dir.replace(REPO + '/', '')} has one variable "sign_in_fallback_tenant_id"`).toHaveLength(1);
      return found[0]!;
    };
    const variableNamed = (dir: string, name: string) => blocks(tfFiles(dir), 'variable').filter((b) => b.labels[0] === name)[0];
    const CONDITION = 'var.sign_in_fallback_tenant_id==""||can(regex("^ten_[0-9a-z]{26}$",var.sign_in_fallback_tenant_id))';
    for (const dir of [INFRA, TF_INFRA]) {
      const v = variable(dir);
      const at = attributes(v.body);
      expect(at.get('type'), `${dir.replace(REPO + '/', '')}: type string`).toBe('string');
      const validation = nested(v.body, 'validation');
      expect(validation, `${dir.replace(REPO + '/', '')}: one validation`).toHaveLength(1);
      const vat = attributes(inside(validation[0]!));
      expect(vat.get('condition'), `${dir.replace(REPO + '/', '')}: empty, or a company id (ten_ and 26 lower-case letters or digits), nothing else`).toBe(CONDITION);
      const re = /regex\("([^"]+)"/.exec(vat.get('condition') ?? '')?.[1] ?? '';
      expect(MALFORMED.filter((m: string) => new RegExp(re).test(m)), `${dir.replace(REPO + '/', '')}: no malformed id passes the pattern`).toEqual([]);
      expect(new RegExp(re).test(GOOD), `${dir.replace(REPO + '/', '')}: a good id passes`).toBe(true);
    }
    // Defaults: today's value per folder, so a merge changes nothing anywhere. infra/: the production first company (as founding_tenant_id); talent-flow-infra/: empty (as its legacy_tenant_id).
    const founding = attributes(variableNamed(INFRA, 'founding_tenant_id')!.body).get('default') ?? '';
    expect(founding, 'infra/ founding_tenant_id has a company id as its default').toMatch(/^"ten_[0-9a-z]{26}"$/);
    expect(attributes(variable(INFRA).body).get('default'), 'infra/: the default is the production first company, the same value as founding_tenant_id').toBe(founding);
    expect(attributes(variable(TF_INFRA).body).get('default'), 'talent-flow-infra/: the default is empty (the rule is off there today)').toBe('""');
    // The settings.
    const lambdas = blocks(tfFiles(INFRA), 'resource').filter((b) => b.labels[0] === 'aws_lambda_function' && attributes(b.body).get('function_name') === '"tenantPreToken"');
    expect(lambdas, 'one tenantPreToken function in infra/').toHaveLength(1);
    const naleko = settingsOf(lambdas[0]!);
    expect(naleko.get('SIGN_IN_FALLBACK_TENANT_ID'), 'tenantPreToken: SIGN_IN_FALLBACK_TENANT_ID = var.sign_in_fallback_tenant_id').toBe('var.sign_in_fallback_tenant_id');
    expect(naleko.has('LEGACY_TENANT_ID'), 'tenantPreToken: no LEGACY_TENANT_ID').toBe(false);
    const tfFns = blocks(tfFiles(TF_INFRA), 'resource').filter((b) => b.labels[0] === 'aws_lambda_function' && b.labels[1] === 'talent_flow_pre_token_trigger');
    expect(tfFns, 'one TalentFlow pre-token function in talent-flow-infra/').toHaveLength(1);
    const tfSet = settingsOf(tfFns[0]!);
    expect(tfSet.get('SIGN_IN_FALLBACK_TENANT_ID'), 'TalentFlow trigger: SIGN_IN_FALLBACK_TENANT_ID = var.sign_in_fallback_tenant_id').toBe('var.sign_in_fallback_tenant_id');
    expect(tfSet.has('LEGACY_TENANT_ID'), 'TalentFlow trigger: no LEGACY_TENANT_ID').toBe(false);
    for (const [what, map] of [['tenantPreToken', naleko], ['TalentFlow trigger', tfSet]] as const) {
      expect(map.has('TENANTS_TABLE'), `${what}: still names the tenants table`).toBe(true);
      expect([...map.keys()].sort(), `${what}: only its table and the new setting (plus ADMIN_GROUP on the TalentFlow one)`).toEqual(what === 'tenantPreToken' ? ['SIGN_IN_FALLBACK_TENANT_ID', 'TENANTS_TABLE'] : ['ADMIN_GROUP', 'SIGN_IN_FALLBACK_TENANT_ID', 'TENANTS_TABLE']);
    }
    // Dev: infra/env/dev.tfvars empties it (the Naleko pool's rule goes off on dev); talent-flow-infra/env/dev.tfvars needs no line, but if it has one it is empty.
    expect(tfvar(join(INFRA, 'env', 'dev.tfvars'), 'sign_in_fallback_tenant_id'), 'infra/env/dev.tfvars sets sign_in_fallback_tenant_id to ""').toBe('');
    const tfDev = tfvar(join(TF_INFRA, 'env', 'dev.tfvars'), 'sign_in_fallback_tenant_id');
    expect([undefined, ''], 'talent-flow-infra/env/dev.tfvars: no line, or an empty one').toContain(tfDev);
    // No other tfvars file or workflow hands the new variable a value (production keeps the default until Iggie's read says none).
    for (const dir of [join(INFRA, 'env'), join(TF_INFRA, 'env')]) {
      for (const f of readdirSync(dir).filter((x) => x.endsWith('.tfvars') && x !== 'dev.tfvars')) {
        expect(readFileSync(join(dir, f), 'utf8'), `${f} does not set sign_in_fallback_tenant_id`).not.toContain('sign_in_fallback_tenant_id');
      }
    }
    const wfDir = join(REPO, '.github', 'workflows');
    for (const f of existsSync(wfDir) ? readdirSync(wfDir) : []) {
      expect(readFileSync(join(wfDir, f), 'utf8'), `${f} does not pass sign_in_fallback_tenant_id`).not.toMatch(/sign_in_fallback_tenant_id|SIGN_IN_FALLBACK/i);
    }
    // The other legacy settings and variables stay as they are (D-390.8): they still place old people and old rows.
    for (const dir of [INFRA, TF_INFRA]) {
      const text = tfFiles(dir).map((f) => stripComments(readFileSync(f, 'utf8'))).join('\n');
      expect(text, `${dir.replace(REPO + '/', '')}: legacy_tenant_id is still a variable`).toMatch(/variable\s+"legacy_tenant_id"/);
      expect(text.match(/LEGACY_TENANT_ID\s*=\s*var\.[a-z_]+/g)?.length ?? 0, `${dir.replace(REPO + '/', '')}: other functions still have LEGACY_TENANT_ID settings`).toBeGreaterThan(0);
    }
    expect(readFileSync(join(TF_INFRA, 'variables.tf'), 'utf8'), 'talent-flow-infra still has roles_legacy_tenant_id').toMatch(/variable\s+"roles_legacy_tenant_id"/);
    expect(tfvar(join(INFRA, 'env', 'dev.tfvars'), 'legacy_tenant_id'), 'dev.tfvars: legacy_tenant_id is still the dev first company').toBe(tfvar(join(INFRA, 'env', 'dev.tfvars'), 'founding_tenant_id'));
  });

  // ---------------------------------------------------------------------------------------------- AC-B3 the seed

  test('AC-B3 The seed: every login of company A has exactly one Member row for A; B and the walk company keep their own (named logins are a floor); no-company has none and exists; a second run changes nothing', async () => {
    once();
    test.setTimeout(6 * 60_000);
    const A_ROLES = ['hr', 'it', 'guest', 'employee', 'victim', 'hr-notick', 'tf', 'manager', 'hm-it', 'approver', 'offer-tick'];
    const B_ROLES = ['hr-b', 'admin-b', 'manager-b'];
    const C_ROLES = ['hr-c', 'tf-b', 'it-b'];
    const o = runSeed();
    expect(o.code, `the seed runs and ends 0 (${o.stderr.slice(-500)})`).toBe(0);
    const rows = memberRows(o);
    const of = (t: string) => rows.filter((m) => m.tenant === t).map((m) => m.sub).sort();
    // Named logins are a floor, not a ceiling: a later card may add a seed login with a Member row (D-390b floor rule), so no exact list and no total.
    const wanted = (names: string[], t: string) => names.map(subOf).filter((s) => !of(t).includes(s));
    expect.soft(wanted(A_ROLES, DEV_A), 'company A: each of these eleven logins has a row for A').toEqual([]);
    expect.soft(wanted(B_ROLES, DEV_B), 'company B: hr-b, admin-b, manager-b each have a row for B').toEqual([]);
    expect.soft(wanted(C_ROLES, DEV_C), 'the walk company: hr-c, tf-b, it-b each have a row for the walk company').toEqual([]);
    for (const [names, own] of [[B_ROLES, DEV_B], [C_ROLES, DEV_C]] as const) {
      for (const n of names) expect.soft(rows.filter((m) => m.sub === subOf(n)).map((m) => m.tenant), `${n} has only its own company's row`).toEqual([own]);
    }
    for (const n of A_ROLES) expect.soft(rows.filter((m) => m.sub === subOf(n)).map((m) => m.tenant), `${n} has exactly one row, for company A`).toEqual([DEV_A]);
    const perSub = new Map<string, number>();
    for (const m of rows) perSub.set(m.sub, (perSub.get(m.sub) ?? 0) + 1);
    expect.soft([...perSub.entries()].filter(([, n]) => n !== 1), 'no login has two Member rows').toEqual([]);
    for (const m of rows) {
      expect.soft(String(m.row['tenant_id']?.S), `the row of ${m.sub} names the company in its own key`).toBe(m.tenant);
      expect.soft(String(m.row['created_at']?.S ?? ''), `the row of ${m.sub} has a created_at`).not.toBe('');
    }
    // The no-company login exists in the Naleko pool, in group employee (and the robots group), with a password in Secrets Manager, and never a Member row.
    const nc = o.cognito.users.naleko[login('no-company')];
    expect(nc, 'the no-company login is made in the Naleko pool').toBeTruthy();
    expect.soft([...(nc?.groups ?? [])].sort(), 'no-company: group employee, and e2e-robots like every test login').toEqual(['e2e-robots', 'employee']);
    expect.soft(o.cognito.users.tf[login('no-company')], 'no-company is not in the TalentFlow pool').toBeUndefined();
    expect.soft(Boolean(o.secrets['pepla-dev/e2e/no-company']?.password), 'no-company has its password in pepla-dev/e2e/no-company').toBe(true);
    expect.soft(rows.some((m) => m.sub === subOf('no-company')), 'no-company has no Member row').toBe(false);
    // The TalentFlow pool's tf-<group> logins get no company A row (that pool's rule is already off on dev; spec step B).
    for (const name of Object.keys(o.cognito.users.tf)) expect.soft(rows.some((m) => m.sub === `sub-${name}`), `${name} (TalentFlow pool) has no Member row`).toBe(false);
    // The seed prints no password, address or sub.
    const text = `${o.stdout}\n${o.stderr}`;
    expect(text, 'no sub in the output').not.toContain(subOf('hr'));
    expect(text, 'no no-company password in the output').not.toContain(o.secrets['pepla-dev/e2e/no-company']?.password ?? 'x-never-there');

    // A second run on the first run's world changes nothing.
    const again = runSeed(clone(o.world));
    expect(again.code, 'a second run ends 0').toBe(0);
    expect.soft(memberRows(again).map((m) => `${m.sub} ${m.tenant}`).sort(), 'a second run: the same Member rows').toEqual(rows.map((m) => `${m.sub} ${m.tenant}`).sort());
    expect.soft(JSON.stringify(tenantRows(again).filter((r) => String(r['pk']?.S).startsWith('USER#')).sort((x, y) => String(x['pk']?.S).localeCompare(String(y['pk']?.S)))), 'a second run: no Member row is changed').toBe(
      JSON.stringify(tenantRows(o).filter((r) => String(r['pk']?.S).startsWith('USER#')).sort((x, y) => String(x['pk']?.S).localeCompare(String(y['pk']?.S)))));
    expect.soft(Object.keys(again.cognito.users.naleko).length, 'a second run: no new login').toBe(Object.keys(o.cognito.users.naleko).length);

    // An existing row stays as it is (its created_at is not rewritten).
    const w = clone(o.world);
    const hr = w.tables[TENANTS]!.find((r) => r['pk']?.S === `USER#${subOf('hr')}`)!;
    hr['created_at'] = { S: '2020-01-02T03:04:05Z' };
    const kept = runSeed(w);
    expect.soft(memberRows(kept).find((m) => m.sub === subOf('hr'))?.row['created_at']?.S, 'an existing Member row of hr keeps its created_at').toBe('2020-01-02T03:04:05Z');

    // A login whose sub cannot be read: a line starting "warning", no row for it, the other rows still written, the run ends 0.
    for (const missing of ['hr', 'tf', 'employee']) {
      const r = runSeed({ cognito: { nosub: [login(missing)] } as never });
      expect.soft(r.code, `${missing} without a sub: the seed still ends 0`).toBe(0);
      expect.soft(warnings(r).length, `${missing} without a sub: a line starting "warning"`).toBeGreaterThan(0);
      const set = memberRows(r).filter((m) => m.tenant === DEV_A).map((m) => m.sub).sort();
      expect.soft(set.includes(subOf(missing)), `${missing} without a sub: no row for it`).toBe(false);
      expect.soft(A_ROLES.filter((x) => x !== missing).map(subOf).filter((x) => !set.includes(x)), `${missing} without a sub: the other ten are still written`).toEqual([]);
      expect.soft(memberRows(r).some((m) => m.sub === 'sub-' || m.sub === ''), `${missing} without a sub: no blank row`).toBe(false);
    }

    // The loader hands the no-company login to the run, masked first, with the earlier ones kept.
    const l = runLoader();
    expect(l.code, 'the loader ends 0').toBe(0);
    expect.soft(l.requested, 'it asks for pepla-dev/e2e/no-company').toContain('pepla-dev/e2e/no-company');
    expect.soft(l.env['E2E_NO_COMPANY_EMAIL'], 'E2E_NO_COMPANY_EMAIL is the login').toBe(login('no-company'));
    expect.soft(Boolean(l.env['E2E_NO_COMPANY_PASSWORD']), 'E2E_NO_COMPANY_PASSWORD is handed over').toBe(true);
    const maskAt = l.stdout.indexOf(`::add-mask::${l.env['E2E_NO_COMPANY_PASSWORD']}`);
    expect.soft(maskAt, 'its password is masked').toBeGreaterThanOrEqual(0);
    for (const k of ['E2E_HR', 'E2E_HR_B', 'E2E_ADMIN_B', 'E2E_MANAGER_B', 'E2E_TF_ONLY']) expect.soft(l.env[`${k}_EMAIL`], `${k} is still handed over`).toBeTruthy();
  });

  // ---------------------------------------------------------------------------------------------- AC-B4 the check tool

  test('AC-B4 The check tool prints only counts (and, with --list, ids), reads both pools, writes nothing, and exits 0 only when no Naleko-pool sign-in has none or several', async () => {
    once();
    test.setTimeout(6 * 60_000);
    const [p0, p1, p2, p3, p4, p5] = PEOPLE as [typeof PEOPLE[0], typeof PEOPLE[0], typeof PEOPLE[0], typeof PEOPLE[0], typeof PEOPLE[0], typeof PEOPLE[0]];
    const mixed = () => world(
      [user(p0), user(p1), user(p2), user(p3)],
      [user(p4, ['HiringManager']), user(p5, ['TalentFlowAdmin'])],
      [member(p0.sub, A), member(p1.sub, B), member(p3.sub, A), member(p3.sub, B), member(p4.sub, A)],
    );
    const secrets = (r: ToolRun): string[] => [...PEOPLE.flatMap((p) => [p.email, p.given, p.family, p.email.split('@')[0]!]), 'STAFF-SECRET-77', A, B, 'Kestrel Freight', 'Umoya Water', TENANTS].filter((x) => r.out.includes(x));

    // (a) a mixed world: four count lines, exit 1, ids only with --list, nothing of a person or a company.
    const plain = tool(['--env', 'dev'], mixed());
    expect.soft(plain.code, `mixed world: exit 1 while a sign-in has none or several (${plain.out.slice(-400)})`).toBe(1);
    expect.soft([count(plain, 'Sign-ins'), count(plain, 'With one company'), count(plain, 'With none'), count(plain, 'With several')], 'mixed world: the four count lines (Sign-ins, With one company, With none, With several)').toEqual([6, 3, 2, 1]);
    expect.soft(secrets(plain), 'mixed world: no email, name, staff number, company id or company name in the output').toEqual([]);
    for (const p of PEOPLE) expect.soft(plain.out, `without --list no sub is printed (${p.sub})`).not.toContain(p.sub);
    const listed = tool(['--env', 'dev', '--list'], mixed());
    expect.soft(listed.code, 'with --list: still exit 1').toBe(1);
    expect.soft([count(listed, 'Sign-ins'), count(listed, 'With one company'), count(listed, 'With none'), count(listed, 'With several')], 'with --list: the same four counts').toEqual([6, 3, 2, 1]);
    for (const p of [p2, p5]) expect.soft(listed.out, `with --list: the id of a sign-in with none is printed (${p.sub})`).toContain(p.sub);
    for (const p of [p0, p1, p4]) expect.soft(listed.out, `with --list: the id of a sign-in with one company is not printed (${p.sub})`).not.toContain(p.sub);
    expect.soft(secrets(listed), 'with --list: still no email, name, staff number, company id or company name').toEqual([]);

    // (b) it reads both pools, and writes nothing: only reads of Cognito and of the company list, no write of any kind.
    const pools = new Set(plain.calls.filter((c) => c.service === 'cognito' && c.op === 'ListUsers').map((c) => c.input?.UserPoolId));
    expect.soft([...pools].sort(), 'it lists the users of both pools').toEqual([NALEKO_POOL.id, TF_POOL.id].sort());
    expect.soft(writes(plain.calls), 'it writes nothing (no PutItem, UpdateItem, DeleteItem, transaction, Admin* call, Lambda call or mail)').toEqual([]);
    expect.soft(plain.calls.filter((c) => c.service === 'dynamodb').every((c) => (c.table ?? c.input?.TableName) === TENANTS), 'it reads only the company list').toBe(true);
    expect(JSON.stringify(plain.world.tables), 'the company list is unchanged').toBe(JSON.stringify(mixed().tables));

    // (c) nothing missing: exit 0, every line present, none and several are 0.
    const fine = tool(['--env', 'dev'], world([user(p0), user(p1)], [user(p4)], [member(p0.sub, A), member(p1.sub, B), member(p4.sub, A)]));
    expect.soft(fine.code, `every sign-in has one company: exit 0 (${fine.out.slice(-300)})`).toBe(0);
    expect.soft([count(fine, 'Sign-ins'), count(fine, 'With one company'), count(fine, 'With none'), count(fine, 'With several')], 'every sign-in has one company: 3, 3, 0, 0').toEqual([3, 3, 0, 0]);
    // exit 1 for none alone, and for several alone.
    const onlyNone = tool(['--env', 'dev'], world([user(p0), user(p2)], [], [member(p0.sub, A)]));
    expect.soft([onlyNone.code, count(onlyNone, 'With none'), count(onlyNone, 'With several')], 'one sign-in with none: exit 1').toEqual([1, 1, 0]);
    const onlySeveral = tool(['--env', 'dev'], world([user(p0)], [], [member(p0.sub, A), member(p0.sub, B)]));
    expect.soft([onlySeveral.code, count(onlySeveral, 'With none'), count(onlySeveral, 'With several')], 'one sign-in with several: exit 1').toEqual([1, 0, 1]);
    const nobody = tool(['--env', 'dev'], world([], []));
    expect.soft([nobody.code, count(nobody, 'Sign-ins')], 'no sign-ins at all: exit 0 and "Sign-ins: 0"').toEqual([0, 0]);

    // (d) a person with a live pending move row is still counted "none" (a false alarm, the safe direction), and the tool says so.
    const moving = tool(['--env', 'dev'], world([user(p0), user(p2)], [], [member(p0.sub, A), pending(p2.email, B)]));
    expect.soft([moving.code, count(moving, 'With none'), count(moving, 'With one company')], 'a pending move row: counted as none (exit 1), not as one company').toEqual([1, 1, 1]);
    expect.soft(moving.out, 'and the output says a pending move row can be a false alarm').toMatch(/pending move/i);
    expect.soft(secrets(moving), 'no address in the pending-row case either').toEqual([]);

    // (e) many pages: 130 sign-ins in one pool and 70 in the other, all with a company: all 200 are counted (an unread page would show as fewer).
    const many = (n: number, tag: string): PoolUser[] => Array.from({ length: n }, (_, i) => user({ sub: `sub-${tag}-${String(i).padStart(4, '0')}`, given: 'Gx', family: 'Hy', email: `p${i}.${tag}@bulk-nh390b.example` }));
    const nal = many(130, 'n');
    const tfm = many(70, 't');
    const rowsAll = [...nal, ...tfm].map((u) => member(u.sub, A));
    const big = tool(['--env', 'dev'], world(nal, tfm, rowsAll));
    expect.soft([big.code, count(big, 'Sign-ins'), count(big, 'With one company'), count(big, 'With none')], '200 sign-ins over several pages: all counted, exit 0').toEqual([0, 200, 200, 0]);
    // the last page of each pool is read too: the only sign-in with none is the very last one of each pool.
    const lastNone = tool(['--env', 'dev'], world(nal, tfm, [...nal.slice(0, -1), ...tfm.slice(0, -1)].map((u) => member(u.sub, A))));
    expect.soft([lastNone.code, count(lastNone, 'With none')], 'the last sign-in of each pool is read: two with none, exit 1').toEqual([1, 2]);

    // (f) a failing read is never reported as a clean count.
    const failDb = tool(['--env', 'dev'], mixed(), { fail: { service: 'dynamodb', message: 'ProvisionedThroughputExceededException: slow' } });
    expect.soft(failDb.code, 'a failing company-list read: exit is not 0').not.toBe(0);
    expect.soft(count(failDb, 'With none'), 'a failing company-list read: no "With none" count is printed as if it were whole').toBeNull();
    const failCognito = tool(['--env', 'dev'], mixed(), { extra: { cognitoFail: ['ListUsers'] } });
    expect.soft(failCognito.code, 'a failing sign-in list: exit is not 0').not.toBe(0);
    expect.soft(count(failCognito, 'With none'), 'a failing sign-in list: no "With none" count is printed').toBeNull();

    // (g) how it finds the two pools, and what it refuses. dev: the pool named naleko-dev-user-pool and the one named talent-flow-user-pool, by name. Any env: the two ids as flags.
    expect.soft(plain.calls.some((c) => c.service === 'cognito' && c.op === 'ListUserPools'), 'dev: it finds the pools by name (ListUserPools)').toBe(true);
    const prodWorld = world([user(p0), user(p2)], [user(p4)], [member(p0.sub, A), member(p4.sub, A)]);
    prodWorld.tables = { 'naleko-people-prod-tenants': prodWorld.tables[TENANTS]! };
    const prod = tool(['--env', 'prod', '--naleko-pool', NALEKO_POOL.id, '--talent-flow-pool', TF_POOL.id], prodWorld);
    expect.soft([prod.code, count(prod, 'Sign-ins'), count(prod, 'With one company'), count(prod, 'With none')], '--env prod with the two pool ids reads the prod company list: 3, 2, 1, exit 1').toEqual([1, 3, 2, 1]);
    expect.soft(prod.calls.filter((c) => c.service === 'dynamodb').every((c) => (c.table ?? c.input?.TableName) === 'naleko-people-prod-tenants'), '--env prod reads only naleko-people-prod-tenants').toBe(true);
    const prodNoFlags = tool(['--env', 'prod'], prodWorld);
    expect.soft(prodNoFlags.code, '--env prod without the pool ids is refused (the prod pool\'s name is not in the repository)').not.toBe(0);
    expect.soft(prodNoFlags.out, 'the refusal names the flags').toContain('--naleko-pool');
    expect.soft(count(prodNoFlags, 'Sign-ins'), 'a refusal prints no counts').toBeNull();
    for (const args of [[], ['--env'], ['--env', 'staging'], ['--list']]) {
      const r = tool(args, mixed());
      expect.soft(r.code, `${JSON.stringify(args)}: refused, exit is not 0`).not.toBe(0);
      expect.soft(count(r, 'Sign-ins'), `${JSON.stringify(args)}: refused, no counts`).toBeNull();
      expect.soft(r.calls.filter((c) => c.service === 'cognito' || c.service === 'dynamodb'), `${JSON.stringify(args)}: refused before any AWS read`).toEqual([]);
    }
    const dup = world([user(p0)], [user(p4)], [member(p0.sub, A), member(p4.sub, A)]);
    dup.cognito.pools['af-south-1_Nh390bTwin'] = { name: NALEKO_POOL.name, users: [] };
    const twin = tool(['--env', 'dev'], dup);
    expect.soft(twin.code, 'two pools with the same name: refused, exit is not 0').not.toBe(0);
    expect.soft(count(twin, 'Sign-ins'), 'two pools with the same name: no counts').toBeNull();
    const missingPool = world([user(p0)], [], [member(p0.sub, A)]);
    delete missingPool.cognito.pools[TF_POOL.id];
    const none = tool(['--env', 'dev'], missingPool);
    expect.soft(none.code, 'a pool that is not there: refused, exit is not 0').not.toBe(0);
    expect.soft(count(none, 'Sign-ins'), 'a pool that is not there: no counts (half a count would look clean)').toBeNull();
  });

  // ---------------------------------------------------------------------------------------------- AC-B5 placed people unchanged

  test('AC-B5 Unchanged for people who have a company: a company B row still gives B; the shared "who is in this company" and old-row rules keep LEGACY_TENANT_ID; only the two triggers read the new setting', async () => {
    once();
    for (const which of WHICH) {
      for (const fb of [TA, '', null]) {
        const r = fire(which, { members: [mem(SUB, TB)], fallback: fb, legacy: TA });
        expect.soft([...new Set(claimsOf(r))], `${which}: a Member row for B gives B, never A (setting ${fb === null ? 'missing' : JSON.stringify(fb)}, LEGACY_TENANT_ID = A)`).toEqual([TB]);
        expect.soft(claimsOf(r).includes(TA), `${which}: A is never on the token`).toBe(false);
      }
    }
    // The shared helpers still read LEGACY_TENANT_ID and do not read the new setting.
    for (const f of ['membership.mjs', 'tenant.mjs']) {
      const code = stripJs(readFileSync(join(REPO, 'lambda', 'shared', f), 'utf8'));
      expect(code, `lambda/shared/${f} still reads LEGACY_TENANT_ID`).toContain('LEGACY_TENANT_ID');
      expect(code, `lambda/shared/${f} does not read SIGN_IN_FALLBACK_TENANT_ID`).not.toContain('SIGN_IN_FALLBACK_TENANT_ID');
    }
    const h = runHelper([{ fn: 'ownsRow', args: [{ employee_id: 'E-OLD' }, TA] }, { fn: 'ownsRow', args: [{ employee_id: 'E-OLD' }, TB] }, { fn: 'ownsRow', args: [{ employee_id: 'E-B', tenant_id: TB }, TA] }], { LEGACY_TENANT_ID: TA });
    expect(h.importError, 'lambda/shared/tenant.mjs loads').toBeUndefined();
    expect.soft(h.results.map((r) => r.value), 'a row with no company still belongs to the legacy company only; another company\'s row never does').toEqual([true, false, false]);
    // Only the two triggers read the new setting: no other function source names it.
    const readers: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules') continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(mjs|js|cjs|ts)$/.test(name) && !/\.test\./.test(name) && stripJs(readFileSync(p, 'utf8')).includes('SIGN_IN_FALLBACK_TENANT_ID')) readers.push(p.replace(`${REPO}/lambda/`, ''));
      }
    };
    walk(join(REPO, 'lambda'));
    // nh-390-b.2 (NH-376): personLeftSignIn reads it too (the leaver with no Member row, NH-376 D-376.10 step 4). No other function does.
    expect.soft(readers.sort(), 'only tenantPreToken, talentFlowPreTokenTrigger and personLeftSignIn read SIGN_IN_FALLBACK_TENANT_ID').toEqual(['personLeftSignIn/index.mjs', 'talentFlowPreTokenTrigger/index.js', 'tenantPreToken/index.mjs']);
  });

  // ---------------------------------------------------------------------------------------------- AC-B6 company B walk

  test('AC-B6 Company B walk: with the rule off, a sign-in with no Member row gets no company (not company A), and every company route refuses a token with no company', async () => {
    once();
    test.setTimeout(4 * 60_000);
    for (const which of WHICH) {
      // Someone of company B whose Member row is missing, signing in while company A is the legacy company.
      const r = fire(which, { legacy: TA, fallback: '', attacker: true, extra: [mem('another-b-person', TB)] });
      expect.soft(claimsOf(r), `${which}: no row, LEGACY_TENANT_ID = A, new setting empty, B named in attributes and client metadata: no company on the token`).toEqual([]);
      expect.soft(skipped(r, 'none'), `${which}: the skip is logged`).toBe(true);
    }
    // What such a token meets: every company route answers 403 { error: "Forbidden" }, and the data stores are not read.
    const routes = ['getCandidates', 'getItTasks', 'getProvisioningBundles', 'getUserNotifications', 'getPanelMembers', 'getHiringManagers'];
    for (const handler of routes) {
      const r = ask(handler, 'noTenant');
      expect.soft(statusOf(r), `${handler}: a token with no company is refused with 403 (${describe(r)})`).toBe(403);
      expect.soft(bodyOf(r), `${handler}: with exactly { "error": "Forbidden" }`).toEqual({ error: 'Forbidden' });
      expect.soft(callsOf(r), `${handler}: and no AWS call`).toEqual([]);
    }
  });

  // ---------------------------------------------------------------------------------------------- AC-B7 dev

  test('AC-B7 @pepla-dev The no-company login signs in and its token has no company, a company route refuses it; company A\'s HR and company B\'s HR still reach their own company', async ({ page }, testInfo) => {
    test.skip(!ON_DEV, 'Runs on pepla-dev only: it needs the deployed trigger and the real setting.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once, at one width.');
    test.setTimeout(6 * 60_000);
    const env = (k: string): string => process.env[k] ?? '';
    const logins = {
      none: { email: env('E2E_NO_COMPANY_EMAIL'), password: env('E2E_NO_COMPANY_PASSWORD') },
      hrA: { email: env('E2E_HR_EMAIL'), password: env('E2E_HR_PASSWORD') },
      hrB: { email: env('E2E_HR_B_EMAIL'), password: env('E2E_HR_B_PASSWORD') },
    };
    for (const [k, v] of Object.entries(logins)) expect(v.email && v.password, `the ${k} login is loaded (load-e2e-logins.py)`).toBeTruthy();
    const { api, clientId, region } = devEnv();
    const tokenOf = async (l: { email: string; password: string }): Promise<string> => {
      const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
        data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: l.email, PASSWORD: l.password } }),
      });
      expect(r.status(), `${l.email.split('@')[0]} signs in at Cognito`).toBe(200);
      return ((await r.json()) as any).AuthenticationResult.IdToken as string;
    };
    const claimsOf2 = (jwt: string): Record<string, unknown> => JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8'));
    const get = async (token: string, path: string) => {
      const r = await page.request.get(`${api}${path}`, { headers: { Authorization: `Bearer ${token}` } });
      return { status: r.status(), body: (await r.json().catch(() => null)) as any };
    };
    const t = { none: await tokenOf(logins.none), hrA: await tokenOf(logins.hrA), hrB: await tokenOf(logins.hrB) };
    const companyOf = (jwt: string): string => String(claimsOf2(jwt)['tenant_id'] ?? '');
    expect.soft(companyOf(t.none), 'the no-company login\'s token carries no company').toBe('');
    expect.soft(companyOf(t.hrA), 'company A\'s HR carries a company').toMatch(ID);
    expect.soft(companyOf(t.hrB), 'company B\'s HR carries a company').toMatch(ID);
    expect.soft(companyOf(t.hrA), 'and they are not the same company').not.toBe(companyOf(t.hrB));
    const refused = await get(t.none, '/v1/company/modules');
    expect.soft([refused.status, refused.body], 'GET /v1/company/modules with no company: 403 Forbidden').toEqual([403, { error: 'Forbidden' }]);
    const nameRefused = await get(t.none, '/v1/company');
    expect.soft([nameRefused.status, nameRefused.body], 'GET /v1/company with no company: 403 Forbidden').toEqual([403, { error: 'Forbidden' }]);
    for (const who of ['hrA', 'hrB'] as const) {
      const m = await get(t[who], '/v1/company/modules');
      expect.soft(m.status, `${who}: GET /v1/company/modules still answers 200`).toBe(200);
      const c = await get(t[who], '/v1/company');
      expect.soft([c.status, typeof c.body?.name], `${who}: GET /v1/company still names their own company`).toEqual([200, 'string']);
    }
    expect.soft((await get(t.hrA, '/v1/company')).body?.name, 'A and B read two different company names').not.toBe((await get(t.hrB, '/v1/company')).body?.name);
  });
});
