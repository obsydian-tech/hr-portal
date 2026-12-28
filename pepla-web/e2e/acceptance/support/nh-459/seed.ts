import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runScript } from '../mod-01/lambda-harness';
import { REPO, SEED, TENANTS, A, B, C, companyCard, login as mail, nalekoGroups, runLoader, type CognitoWorld, type Row, type Tables } from '../nh-389/world';

/**
 * NH-459 (HD-02), AC-10 to AC-12: the test system's seed (scripts/ci/seed-dev.py) run in its own python process against a fake AWS
 * (./seed-run.py), and the script that switches modules. dev-ids.json holds the two companies and their people: the seed reads it too.
 */
export type Someone = { id: string; first: string; last: string; title: string; dept: string; email: string | null; login?: string };
export type Co = { tenant: string; name: string; modules: string[]; open: boolean; people: Someone[] };
const DATA = JSON.parse(readFileSync(join(__dirname, 'dev-ids.json'), 'utf8')) as { shop: Co; factory: Co };
export const SHOP = DATA.shop;
export const FACTORY = DATA.factory;
export const PEOPLE = 'naleko-people-dev-core-people';
export const HELP_DESK = 'naleko-people-dev-help-desk';
export const F = { TENANTS };
export const logins = (): Array<{ login: string; tenant: string }> => [SHOP, FACTORY].flatMap((c) => c.people.filter((p) => p.login).map((p) => ({ login: p.login!, tenant: c.tenant })));

type SeedWorld = { tables: Tables; cognito?: CognitoWorld; secrets?: Record<string, unknown> };
export type Out = { code: number; stdout: string; stderr: string; lines: string[]; tables: Tables; cognito: CognitoWorld; world: SeedWorld; peopleCalls: number };
export function runSeed(w: Partial<SeedWorld> = {}, opts: { missing?: string[] } = {}): Out {
  const dir = mkdtempSync(join(tmpdir(), 'nh-459-seed-'));
  const cognito = w.cognito ?? { groups: { naleko: nalekoGroups(), tf: [] }, users: { naleko: {}, tf: {} }, nosub: [] };
  writeFileSync(join(dir, 'world.json'), JSON.stringify({ tables: w.tables ?? {}, cognito, secrets: w.secrets ?? {}, missing: opts.missing ?? [] }));
  const r = spawnSync('python3', ['-I', join(__dirname, 'seed-run.py'), SEED, join(dir, 'world.json'), join(dir, 'after.json')], { cwd: REPO, encoding: 'utf8', timeout: 180_000, maxBuffer: 64 * 1024 * 1024 });
  if (!existsSync(join(dir, 'after.json'))) throw new Error(`the seed-run stand-in wrote nothing: ${(r.stderr ?? '').slice(-1500)}`);
  const after = JSON.parse(readFileSync(join(dir, 'after.json'), 'utf8'));
  const ours = new RegExp(`${SHOP.tenant}|${FACTORY.tenant}`);
  return {
    code: r.status === 0 ? Number(after.code) : (r.status ?? 1), stdout: r.stdout ?? '', stderr: r.stderr ?? '', lines: `${r.stdout}\n${r.stderr}`.split('\n'),
    tables: after.tables, cognito: after.cognito, world: { tables: after.tables, cognito: after.cognito, secrets: after.secrets },
    peopleCalls: (after.calls as Array<{ op: string; table?: string; text?: string }>).filter((c) => c.table === PEOPLE && ours.test(c.text ?? '')).length,
  };
}
export const companyRow = (o: Out, tenant: string): Row | undefined => (o.tables[TENANTS] ?? []).find((r) => r['pk']?.S === `TENANT#${tenant}` && r['sk']?.S === 'PROFILE');
export const peopleOf = (o: Out, tenant: string): Row[] => (o.tables[PEOPLE] ?? []).filter((r) => (r['tenant_id']?.S === tenant || String(r['pk']?.S).startsWith(`TENANT#${tenant}#`)) && r['sk']?.S === 'PROFILE');
export const settingsOf = (o: Out, tenant: string): Row[] => (o.tables[HELP_DESK] ?? []).filter((r) => r['pk']?.S === `TENANT#${tenant}#SETTINGS`);
/** The companies a login belongs to. */
export const memberOf = (o: Out, login: string): string[] => (o.tables[TENANTS] ?? []).filter((r) => r['pk']?.S === `USER#sub-${mail(login)}`).map((r) => String(r['sk']?.S).replace(/^TENANT#/, ''));
export const rowsOutside = (o: Out, tenants: string[]): Row[] => Object.values(o.tables).flat().filter((r) => !tenants.some((t) => r['tenant_id']?.S === t || String(r['pk']?.S).startsWith(`TENANT#${t}`)));

const D = 'ten_d4p4usedc0mpanyd00000000ab';
const E = 'ten_e5l1m1tedc0mpanye0000000ab';
/** The made-up companies that were there before this card, by the ids in the seed. */
export const otherCompanies = (): Array<[string, string]> => [['A', A], ['B', B], ['C', C], ['D', D], ['E', E]];
/** A world in which each older company already has a person, a sign-in and a help desk setting of its own that the seed does not write. */
export function plantOld(): SeedWorld {
  const S = (v: string) => ({ S: v });
  const marker = S('planted by nh-459');
  const zz = 'ten_zzzzzzzzzzzzzzzzzzzzzzzzzz';
  const all = [...otherCompanies().map(([, t]) => t), zz];
  return {
    tables: {
      [TENANTS]: [
        companyCard(zz, 'A company nobody seeds', { marker, modules: { SS: ['onboarding'] } }),
        ...all.map((t, i) => ({ pk: S(`USER#sub-planted-${i}`), sk: S(`TENANT#${t}`), tenant_id: S(t), marker })),
      ],
      [PEOPLE]: all.map((t, i) => ({ pk: S(`TENANT#${t}#PERSON#01940459-0000-7000-8000-00000ffff00${i}`), sk: S('PROFILE'), kind: S('PROFILE'), tenant_id: S(t), person_id: S(`01940459-0000-7000-8000-00000ffff00${i}`), status: S('ACTIVE'), first_name: S('Planted'), last_name: S(`Person${i}`), marker })),
      [HELP_DESK]: all.map((t) => ({ pk: S(`TENANT#${t}#SETTINGS`), sk: S('REPLY_TIMES#ACTIVE'), tenant_id: S(t), version: { N: '3' }, marker })),
    },
  };
}
export const loader = () => runLoader();

// ---------------------------------------------------------------- AC-12, the switch script
export type Switched = { code: number; said: string; modules: string[]; history: Array<{ from: string[]; to: string[] }>; tables: Tables };
const T = 'ten_n459n459n459n459n459n459n4';
const listOf = (v: any): string[] => (v?.SS ?? (v?.L ?? []).map((x: any) => x.S) ?? []).slice().sort();
export function switchModules(way: 'on' | 'off', from: { modules: string[] | null; founding?: boolean } | Switched): Switched {
  const tables: Tables = 'tables' in from ? from.tables : {
    [TENANTS]: [companyCard(T, 'A test company', { ...(from.modules ? { modules: { SS: from.modules } } : {}), ...(from.founding ? { founding: { BOOL: true } } : {}) })],
  };
  const r = runScript(join(REPO, 'scripts', 'tenancy', 'set-modules.mjs'), ['--env', 'dev', '--tenant', T, `--${way}`, 'help_desk', '--reason', 'NH-459 AC-12', '--apply'], {
    tables: tables as any, sts: { Account: '424556617428', Arn: 'arn:aws:sts::424556617428:assumed-role/test/nh-459', UserId: 'AROATEST:nh-459' } as any,
  });
  const rows = (r.tables as Tables)[TENANTS] ?? [];
  return {
    code: r.code, said: `${r.stdout}${r.stderr}`.slice(-400), tables: r.tables as Tables,
    modules: listOf(rows.find((x) => x['pk']?.S === `TENANT#${T}` && x['sk']?.S === 'PROFILE')?.['modules']),
    history: rows.filter((x) => x['pk']?.S === `TENANT#${T}` && String(x['sk']?.S).startsWith('MODULES#')).map((x) => ({ from: listOf(x['from']), to: listOf(x['to']) })),
  };
}
