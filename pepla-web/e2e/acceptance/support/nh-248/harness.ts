import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * NH-248: runs scripts/tenancy/convert-recruitment-settings.mjs, the real Standard pack seed and the real settings helpers, each in a
 * fresh Node process, against a fake AWS (./fake-aws, REC-12's copy with code added only: a failure kept to one company's calls,
 * rows slipped in just before a transaction, and a paged Query). Nothing reaches AWS; any AI client fails the import.
 * Written for this card (the runners are adapted from ../rec-12/lambda-harness.ts; nothing is imported from another card's folder).
 */
export const REPO = join(__dirname, '..', '..', '..', '..', '..');
export const LAMBDA = join(REPO, 'lambda');
export const SCRIPT = join(REPO, 'scripts', 'tenancy', 'convert-recruitment-settings.mjs');
export const SETTINGS_HELPER = join(LAMBDA, 'shared', 'recruitment-settings.mjs');
export const PROGRESS_HELPER = join(LAMBDA, 'shared', 'recruitment-actions', 'candidate-progress.mjs');
export const PACK_SEED = join(REPO, 'scripts', 'tenancy', 'module-seeds', 'recruitment.mjs');
const FAKE_AWS = join(__dirname, 'fake-aws');

export const CONFIG = 'talent-flow-config';
export const STATE = 'talent-flow-state';
export const TENANTS = 'naleko-people-dev-tenants';
export const TENANTS_PROD = 'naleko-people-prod-tenants';

/** A row as DynamoDB stores it: attribute name -> AttributeValue. */
export type Row = Record<string, Record<string, unknown>>;
export type Tables = Record<string, Row[]>;
export type Failure = { service: 'dynamodb'; ops?: string[]; message: string; name?: string; nth?: number; match?: string };
export type Race = { match: string; rows: Tables };
export type ScriptRun = { code: number; stdout: string; stderr: string; out: string; tables: Tables; calls: any[]; writes: any[]; args: string[] };

// ---------------------------------------------------------------- values

type Plain = string | number | boolean | null | undefined | Plain[] | { [k: string]: Plain };
/** A row as DynamoDB stores it, from plain values. A `Set` of strings becomes a string set. */
export function av(values: Record<string, Plain | Set<string>>): Row {
  const one = (v: Plain | Set<string>): Record<string, unknown> =>
    v instanceof Set ? { SS: [...v] }
      : v === null ? { NULL: true }
        : typeof v === 'string' ? { S: v }
          : typeof v === 'number' ? { N: String(v) }
            : typeof v === 'boolean' ? { BOOL: v }
              : Array.isArray(v) ? { L: v.map(one) }
                : { M: Object.fromEntries(Object.entries(v as Record<string, Plain>).filter(([, x]) => x !== undefined).map(([k, x]) => [k, one(x)])) };
  const out: Row = {};
  for (const [k, v] of Object.entries(values)) if (v !== undefined) out[k] = one(v);
  return out;
}
/** Plain values from a stored row (the reverse of av). */
export function plain(row: Row | undefined): Record<string, any> | undefined {
  if (!row) return undefined;
  const one = (a: any): any => {
    if ('S' in a) return a.S;
    if ('N' in a) return Number(a.N);
    if ('BOOL' in a) return a.BOOL;
    if ('NULL' in a) return null;
    if ('L' in a) return a.L.map(one);
    if ('M' in a) return Object.fromEntries(Object.entries(a.M).map(([k, v]) => [k, one(v)]));
    if ('SS' in a) return [...a.SS].sort();
    if ('NS' in a) return a.NS.map(Number);
    return a;
  };
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, one(v)]));
}
export const rowsOf = (t: Tables, name: string): Record<string, any>[] => (t[name] ?? []).map((r) => plain(r)!);

// ---------------------------------------------------------------- the companies (all made up)

/** P: the usual prod case (old shapes). N: never saved anything (a founding row). A: the Standard pack. X: a type the script cannot read. OFF: Recruitment off. */
export const P = 'ten_' + 'p'.repeat(26);
export const N = 'ten_' + 'n'.repeat(26);
export const A = 'ten_' + 'a'.repeat(26);
export const X = 'ten_' + 'x'.repeat(26);
export const OFF = 'ten_' + 'o'.repeat(25) + '0';
/** SUS: Recruitment on but the company is SUSPENDED (not ACTIVE). GONE: no Company row at all. */
export const SUS = 'ten_' + 's'.repeat(26);
export const GONE = 'ten_' + 'g'.repeat(26);
/** Companies of single cases (each run with --tenant on a world of its own). */
export const K = 'ten_' + 'k'.repeat(26); // already holds its own INTERVIEW_TYPES (version 2)
export const L = 'ten_' + 'l'.repeat(26); // stored lists for JUNIOR and MID only
export const R = 'ten_' + 'r'.repeat(26); // old PANEL_CONFIG with rules but no interviewRequirements
export const V0 = 'ten_' + 'v0'.repeat(13); // votesRequired holds a 0
export const VM = 'ten_' + 'vm'.repeat(13); // no votesRequired
export const W = 'ten_' + 'w'.repeat(26); // old PANEL_CONFIG that also holds the interview email switches
export const T = 'ten_' + 't'.repeat(26); // a top-level PANEL_CONFIG key the rules do not know
export const E = 'ten_' + 'e'.repeat(26); // an EMAIL_TEMPLATES that fails the check
export const DL = 'ten_' + 'd'.repeat(26); // a stored level DIRECTOR inside interviewRequirements
export const BE = 'ten_' + 'be'.repeat(13); // an entry that is not { type, required? }

export const NAMES: Record<string, string> = { [P]: 'Pityana Freight', [N]: 'Ngcobo Bakeries', [A]: 'Adams Couriers', [X]: 'Xaba Mills', [OFF]: 'Oosthuizen Farms', [SUS]: 'Sithole Cartage' };
export const CANDIDATE = 'CAND-01NH248PPPPPPPPPPPPPP1';
/** Values seeded into the rows that must never be printed (AC-10, AC-8). Each is unique to this world. */
export const SECRET_VALUES = ['ROLE_PLAY', '850000', 'NH248-TEMPLATE-TEXT', 'NH248-PANEL-NOTE', 'nh248-recruiter@pityana.example', 'Pityana', 'Ngcobo', 'Adams Couriers', 'Xaba', 'Oosthuizen', 'Sithole', CANDIDATE];

const AT = '2026-06-01T08:00:00.000Z';
export const LEVELS = ['JUNIOR', 'MID', 'SENIOR'] as const;
export const IV_TYPES = ['PHONE_SCREEN', 'TECHNICAL', 'BEHAVIORAL', 'CULTURE_FIT', 'FINAL'] as const;
export const TYPES = ['STAGE_CONFIG', 'SENIORITY_PROFILES', 'INTERVIEW_TYPES', 'PANEL_CONFIG', 'SCORING_WEIGHTS', 'REJECTION_RULES', 'APPROVAL_RULES', 'SLA_THRESHOLDS', 'SENTIMENT_SCALE', 'EMAIL_TEMPLATES', 'INTELLIGENCE_RULES', 'RETENTION'] as const;
/** The five types prod's old code (main) never reads, and the seven it does. */
export const NEW_FIVE = ['SENIORITY_PROFILES', 'INTERVIEW_TYPES', 'REJECTION_RULES', 'SENTIMENT_SCALE', 'RETENTION'] as const;
export const MAIN_SEVEN = ['STAGE_CONFIG', 'PANEL_CONFIG', 'SCORING_WEIGHTS', 'APPROVAL_RULES', 'SLA_THRESHOLDS', 'EMAIL_TEMPLATES', 'INTELLIGENCE_RULES'] as const;
/** The five interview types as the old page and the pack name them, in the pack's order. */
export const PACK_IV_TYPES = [['PHONE_SCREEN', 'Phone Screen'], ['TECHNICAL', 'Technical'], ['BEHAVIORAL', 'Behavioral'], ['CULTURE_FIT', 'Culture Fit'], ['FINAL', 'Final']].map(([key, label]) => ({ key, label, optional: false }));

export function companyRow(c: string, opts: { modules?: string[]; founding?: boolean; status?: string } = {}): Row {
  return av({ pk: `TENANT#${c}`, sk: 'PROFILE', tenant_id: c, name: NAMES[c] ?? 'Made-up Company', status: opts.status ?? 'ACTIVE', country: 'ZA', created_at: AT, ...(opts.founding ? { founding: true } : {}), ...(opts.modules ? { modules: new Set(opts.modules) } : {}) });
}
/** A person's link to a company, kept in the same table (pk USER#..., sk TENANT#...): never a company to convert. */
const userLink = (c: string, n: number) => av({ pk: `USER#sub-nh248-${n}`, sk: `TENANT#${c}`, tenant_id: c, email: `person${n}@made-up.example` });

/** One stored version of a setting. `active` puts it in the active index. */
export function configRow(c: string, type: string, version: number, active: boolean, data: Record<string, Plain>): Row {
  return av({ PK: `TENANT#${c}`, SK: `CONFIG#${type}#v${version}`, ...(active ? { GSI1PK: `TENANT#${c}#ACTIVE`, GSI1SK: `CONFIG#${type}` } : {}), tenant_id: c, tenantId: c, configType: type, version, isActive: active, data, createdAt: AT, createdBy: 'old-settings-page' });
}
const req = (types: string[], required: string[]) => types.map((type) => ({ type, required: required.includes(type) }));
/** P's interview requirements as the old page stored them (with an entry that leaves `required` out, and a repeat). */
export const P_REQUIREMENTS = {
  JUNIOR: req([...IV_TYPES], ['PHONE_SCREEN']),
  MID: [{ type: 'PHONE_SCREEN', required: true }, { type: 'TECHNICAL' }, { type: 'BEHAVIORAL', required: false }, { type: 'CULTURE_FIT', required: false }, { type: 'FINAL', required: false }],
  SENIOR: [{ type: 'FINAL', required: true }, { type: 'PHONE_SCREEN', required: false }, { type: 'BEHAVIORAL', required: true }, { type: 'CULTURE_FIT', required: false }, { type: 'TECHNICAL', required: true }, { type: 'TECHNICAL', required: true }],
};
export const P_REQUIRED = { JUNIOR: ['PHONE_SCREEN'], MID: ['PHONE_SCREEN', 'TECHNICAL'], SENIOR: ['TECHNICAL', 'BEHAVIORAL', 'FINAL'] };
export const P_PANEL_V2 = { rules: { strongNoVeto: true, votesRequired: { JUNIOR: 1, MID: 2, SENIOR: 3, DIRECTOR: 5 } }, interviewRequirements: P_REQUIREMENTS };
const OLD_STAGE = { enabled: ['APPLICATION_REVIEW', 'TECHNICAL_INTERVIEW', 'OFFER_EXTENDED'] };
const OLD_WEIGHTS = { technical: 30, communication: 25, culturalFit: 25, problemSolving: 20 };
const OLD_APPROVAL = { minimumPassScore: 3.5, requireFinanceApprovalAbove: 850000, escalationThresholdDays: 3 };
const OLD_SLA = { APPLICATION_REVIEW: 24, PHONE_SCREENING: 48, feedbackDueHours: 36 };

export function pRows(c = P): Row[] {
  return [
    configRow(c, 'PANEL_CONFIG', 1, false, { rules: { votesRequired: { JUNIOR: 2, MID: 2, SENIOR: 2 } }, interviewRequirements: { JUNIOR: req([...IV_TYPES], []) } }),
    configRow(c, 'PANEL_CONFIG', 2, true, P_PANEL_V2),
    configRow(c, 'STAGE_CONFIG', 1, true, OLD_STAGE),
    configRow(c, 'SCORING_WEIGHTS', 1, true, OLD_WEIGHTS),
    configRow(c, 'APPROVAL_RULES', 1, true, OLD_APPROVAL),
    configRow(c, 'SLA_THRESHOLDS', 1, true, OLD_SLA),
    configRow(c, 'EMAIL_TEMPLATES', 1, true, {}),
  ];
}
/** P's candidate, locked to PANEL_CONFIG v2 and the version 1 of the other types P has. */
export function candidateRow(): Row {
  return av({
    PK: `CANDIDATE#${CANDIDATE}`, SK: 'SAGA', GSI1PK: `TENANT#${P}`, GSI1SK: `SAGA#${AT}`, candidateId: CANDIDATE, tenant_id: P, tenantId: P,
    firstName: 'Lindiwe', lastName: 'Made-up', positionLevel: 'SENIOR', currentStage: 'INTERVIEW', status: 'ACTIVE', createdAt: AT,
    settingVersions: { PANEL_CONFIG: 2, STAGE_CONFIG: 1, SCORING_WEIGHTS: 1, APPROVAL_RULES: 1, SLA_THRESHOLDS: 1, EMAIL_TEMPLATES: 1 },
  });
}
/** X's PANEL_CONFIG: SENIOR holds a type the five do not know. */
export function xRows(): Row[] {
  return [configRow(X, 'PANEL_CONFIG', 1, true, { rules: { votesRequired: { JUNIOR: 2, MID: 3, SENIOR: 4 } }, interviewRequirements: { JUNIOR: req([...IV_TYPES], ['PHONE_SCREEN']), SENIOR: [{ type: 'TECHNICAL', required: true }, { type: 'ROLE_PLAY', required: true }] } })];
}
/**
 * A's rows: the Standard pack written by the real seed (as dev company A's are), plus a config row whose type is not one of the twelve,
 * as scripts/ci/seed-dev.py writes for dev company A (`TEN04A_cfg-ten04-a-0001`). See T-1 in cards/nh-248.md.
 */
let packed: Row[] | undefined;
export function aRows(): Row[] {
  if (!packed) {
    const r = runScriptFile(join(__dirname, 'pack-run.mjs'), [PACK_SEED, A, 'dev'], { tables: { [CONFIG]: [], [STATE]: [], [TENANTS]: [], [TENANTS_PROD]: [] } });
    if (r.code !== 0) throw new Error(`the Standard pack did not run for company A: ${r.out.slice(-600)}`);
    packed = r.tables[CONFIG]!;
    if (packed.length < 13) throw new Error('the Standard pack wrote fewer rows than twelve settings and a marker for company A');
  }
  return [...structuredClone(packed), configRow(A, 'TEN04A_cfg-ten04-a-0001', 1, true, { note: 'TEN04A' })];
}

/**
 * The world of AC-1: P, N, A, X, OFF (Recruitment off, holding an old PANEL_CONFIG) and SUS (not ACTIVE, Recruitment on, old
 * PANEL_CONFIG), with person rows in the company table between them. The company table is read three rows a page, so a script that
 * reads only the first page misses companies (P comes last).
 */
export function mainWorld(): Tables {
  return {
    [TENANTS]: [
      companyRow(OFF, { modules: ['onboarding'] }), userLink(P, 1), companyRow(A, { modules: ['onboarding', 'recruitment'] }),
      companyRow(SUS, { modules: ['onboarding', 'recruitment'], status: 'SUSPENDED' }), userLink(A, 2), companyRow(N, { founding: true }),
      companyRow(X, { modules: ['recruitment'] }), userLink(N, 3), companyRow(P, { modules: ['onboarding', 'recruitment', 'ask_batsi'] }),
    ],
    [TENANTS_PROD]: [],
    [CONFIG]: [
      ...aRows(), ...pRows(), ...xRows(),
      configRow(OFF, 'PANEL_CONFIG', 1, true, P_PANEL_V2), configRow(SUS, 'PANEL_CONFIG', 1, true, P_PANEL_V2),
    ],
    [STATE]: [candidateRow()],
  };
}
/** A world of one company with Recruitment on and these config rows. */
export function oneWorld(c: string, rows: Row[], opts: { modules?: string[]; founding?: boolean } = { modules: ['onboarding', 'recruitment'] }): Tables {
  return { [TENANTS]: [companyRow(c, opts)], [TENANTS_PROD]: [], [CONFIG]: rows, [STATE]: [] };
}

// ---------------------------------------------------------------- runners

function runScriptFile(file: string, args: string[], world: { tables: Tables; fail?: Failure; beforeTransact?: Race; queryPageSize?: number }): ScriptRun {
  const dir = mkdtempSync(join(tmpdir(), 'nh-248-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify({ tables: structuredClone(world.tables), secrets: {}, pageSize: 3, queryPageSize: world.queryPageSize, cognito: { users: [] }, ...(world.fail ? { fail: world.fail } : {}), ...(world.beforeTransact ? { beforeTransact: world.beforeTransact } : {}) }));
  let code = 0;
  let stdout = '';
  let stderr = '';
  try {
    stdout = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'script-run.mjs'), file, ...args], {
      cwd: dir, encoding: 'utf8', timeout: 60_000, maxBuffer: 32 * 1024 * 1024,
      env: { PATH: `${join(FAKE_AWS, 'bin')}:${process.env['PATH'] ?? ''}`, TEN03_WORLD: worldFile, TEN03_WORLD_OUT: join(dir, 'after.json'), AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh248-fake', AWS_SECRET_ACCESS_KEY: 'nh248-fake' },
    });
  } catch (e: any) {
    code = typeof e.status === 'number' ? e.status : 1;
    stdout = String(e.stdout ?? '');
    stderr = String(e.stderr ?? '');
  }
  const after = existsSync(join(dir, 'after.json')) ? JSON.parse(readFileSync(join(dir, 'after.json'), 'utf8')) : { tables: world.tables, calls: [] };
  const calls = (after.calls ?? []) as any[];
  const writes = calls.filter((c) => c.service === 'dynamodb' && /PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems|ExecuteStatement|BatchExecuteStatement|ExecuteTransaction/.test(c.op));
  return { code, stdout, stderr, out: stdout + stderr, tables: after.tables as Tables, calls, writes, args };
}

/** Every output of every script run in this file, for AC-10. */
export const OUTPUTS: string[] = [];
/** Runs the conversion script once against the fake. The config table is read four rows a page. */
export function convert(args: string[], world: { tables: Tables; fail?: Failure; beforeTransact?: Race }): ScriptRun {
  const r = runScriptFile(SCRIPT, args, { ...world, queryPageSize: 4 });
  OUTPUTS.push(r.out);
  return r;
}

export type StepResult = { ok: boolean; value?: any; error?: { name: string; message: string } };
/** Imports `module` in a fresh process against these tables and runs the steps ({ fn, args } or { get }). */
export function runHelper(module: string, steps: unknown[], tables: Tables = {}): { results: StepResult[]; tables: Tables; calls: any[]; importError?: unknown } {
  const dir = mkdtempSync(join(tmpdir(), 'nh-248-helper-'));
  const worldFile = join(dir, 'world.json');
  const stepsFile = join(dir, 'steps.json');
  writeFileSync(worldFile, JSON.stringify({ tables: structuredClone(tables), secrets: {}, pageSize: 4, cognito: { users: [] } }));
  writeFileSync(stepsFile, JSON.stringify(steps));
  const out = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'helper-run.mjs'), module, stepsFile], {
    cwd: dir, encoding: 'utf8', timeout: 30_000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh248-fake', AWS_SECRET_ACCESS_KEY: 'nh248-fake' },
  });
  const line = out.split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) throw new Error(`the helper run printed no result:\n${out.slice(-1500)}`);
  return JSON.parse(line.slice('@@TEN03@@'.length));
}

/** The pack's values and the validator's verdicts, read from lambda/shared/recruitment-settings.mjs (the file the script must use). */
let defaults: Record<string, any> | undefined;
export function packDefaults(): Record<string, any> {
  if (!defaults) {
    const r = runHelper(SETTINGS_HELPER, [{ get: 'DEFAULTS' }]);
    if (!r.results[0]?.ok) throw new Error('recruitment-settings.mjs exports no DEFAULTS');
    defaults = r.results[0].value as Record<string, any>;
  }
  return structuredClone(defaults);
}
/** validate(type, data, ctx) for each case, as the save handler calls it. */
export function validates(cases: { type: string; data: unknown; ctx?: { levels?: string[]; typeKeys?: string[] } }[]): boolean[] {
  const r = runHelper(SETTINGS_HELPER, cases.map((c) => ({ fn: 'validate', args: [c.type, c.data, c.ctx ?? {}] })));
  return r.results.map((x) => x.ok && x.value === true);
}

// ---------------------------------------------------------------- reading the world after a run

const S = (r: Record<string, any>) => String(r['SK'] ?? '');
/** The stored versions of one type for one company, oldest first. */
export function versionsOf(t: Tables, c: string, type: string): Record<string, any>[] {
  return rowsOf(t, CONFIG).filter((r) => r['PK'] === `TENANT#${c}` && new RegExp(`^CONFIG#${type}#v\\d+$`).test(S(r))).sort((a, b) => a['version'] - b['version']);
}
export function rawVersion(t: Tables, c: string, type: string, version: number): Row | undefined {
  return (t[CONFIG] ?? []).find((r) => (r['PK'] as any)?.S === `TENANT#${c}` && (r['SK'] as any)?.S === `CONFIG#${type}#v${version}`);
}
/** The active version of one type (isActive true), or undefined. More than one active version is an error in the test. */
export function activeOf(t: Tables, c: string, type: string): Record<string, any> | undefined {
  const on = versionsOf(t, c, type).filter((r) => r['isActive'] === true);
  if (on.length > 1) return { many: on.length };
  return on[0];
}
export const auditRows = (t: Tables, c: string) => rowsOf(t, CONFIG).filter((r) => r['PK'] === `TENANT#${c}` && S(r).startsWith('AUDIT#'));
export const markerOf = (t: Tables, c: string) => rowsOf(t, CONFIG).find((r) => r['PK'] === `TENANT#${c}` && S(r) === 'PACK#RECRUITMENT');
/** Every row of one company in one table, as stored, keyed for comparison. */
export function rowsOfCompany(t: Tables, c: string): string[] {
  const out: string[] = [];
  for (const [name, rows] of Object.entries(t)) {
    for (const r of rows) {
      const p = plain(r)!;
      const pk = String(p['PK'] ?? p['pk'] ?? '');
      if (pk === `TENANT#${c}` || p['tenant_id'] === c) out.push(`${name} ${JSON.stringify(r)}`);
    }
  }
  return out.sort();
}
/** The items of every transaction of a run, each with the company its key names. */
export function transactions(r: ScriptRun): { items: any[]; companies: string[] }[] {
  return r.calls.filter((c) => c.service === 'dynamodb' && c.op === 'TransactWriteItems').map((c) => {
    const items = c.input.TransactItems as any[];
    const companies = [...new Set(items.map((i) => {
      const body = i.Put ?? i.Update ?? i.Delete ?? i.ConditionCheck;
      const key = body?.Item ?? body?.Key ?? {};
      return String(key.PK?.S ?? key.pk?.S ?? '').replace(/^TENANT#/, '');
    }))];
    return { items, companies };
  });
}

// ---------------------------------------------------------------- reading the output

/** The output lines that name this company. */
export const linesOf = (out: string, c: string) => out.split('\n').filter((l) => l.includes(c)).join('\n');
const MARKS = /would add|added|would replace|replaced|left alone|stopped|old shape|Failed/gi;
function segment(line: string, start: RegExp): string {
  const m = start.exec(line);
  if (!m) return '';
  const rest = line.slice(m.index + m[0].length);
  MARKS.lastIndex = 0;
  const next = MARKS.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}
/** The type names listed after "would add" / "added" in a company's line (T-2 in cards/nh-248.md). */
export function addsIn(line: string): string[] {
  const seg = segment(line, /would add|\badded\b/i);
  return TYPES.filter((t) => new RegExp(`\\b${t}\\b`).test(seg)).sort();
}
/** The "TYPE vN to vM" pairs after "would replace" / "replaced". */
export function replacesIn(line: string): string[] {
  const seg = segment(line, /would replace|\breplaced\b/i);
  return [...seg.matchAll(/\b([A-Z_]+) v(\d+) to v(\d+)\b/g)].map((m) => `${m[1]} v${m[2]} to v${m[3]}`).sort();
}
