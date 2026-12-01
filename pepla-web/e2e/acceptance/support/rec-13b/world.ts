import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO, type Failure, type Row, type Tables } from '../rec-14/lambda-harness';
import { A, B, SUB, TABLE, av, plain, rowsOf, saga } from '../rec-04/world';
import { ROLES_TABLE, R } from '../rec-04/roles';
import { A_CRITERIA, world as world13, call as call13, ROUTE as ROUTE13 } from '../rec-13/world';
import { withSettings, settingOf } from '../rec-14.2/world';
import { C } from '../rec-04/callers';

/**
 * REC-13 step B: the world of the attach script (scripts/recruitment/attach-roles.mjs). Nothing here is application code.
 *
 * It is REC-13 step A's world (REC-14 step B's world: companies A and B with the real Standard pack, roles, candidates, departments,
 * the hiring manager pool; company A with its own levels MID, SENIOR, LEAD and its own default criteria) with three changes:
 *   1. every candidate SAGA row that had no role_id is taken out (REC-01's and REC-04's role-less rows), so the only legacy rows are
 *      the ones below and every count is known;
 *   2. company A's PANEL_CONFIG panel sizes differ from the built-in ones (MID 6, SENIOR 7, LEAD 5; built-in JUNIOR 2, MID 3, SENIOR 4),
 *      and A holds an older, inactive version of SCORING_WEIGHTS and PANEL_CONFIG with other values, which the script must not read;
 *   3. the legacy candidates of company A and B below.
 *
 * The script runs in a fresh Node process against REC-14's fake AWS (support/rec-14/fake-aws, read only), as REC-03's stage move does
 * (support/rec-14/lambda-harness.ts runScript), with two things added here: the fake may change one candidate row between the script's
 * read and its write (the fake's own flipOnUpdate: before the first UpdateItem on the state table, the row that update aims at gets the
 * values given), and the Scan and Query pages are small (3 and 2 rows), so a script that reads one page only misses rows.
 */
export { A, B, SUB, TABLE, ROLES_TABLE, R, av, plain, rowsOf, settingOf, A_CRITERIA, C };
export type { Failure, Row, Tables };

export const SCRIPT = join(REPO, 'scripts', 'recruitment', 'attach-roles.mjs');
export const WORKFLOW = join(REPO, '.github', 'workflows', 'app-e2e-dev.yml');
export const SEED = join(REPO, 'scripts', 'ci', 'seed-dev.py');
export const PROD_ACCOUNT = '937137806477';
export const DEV_ACCOUNT = '424556617428';
export const STS = {
  dev: { Account: DEV_ACCOUNT, Arn: `arn:aws:sts::${DEV_ACCOUNT}:assumed-role/pepla-github-deploy-dev/rec13b`, UserId: 'AROAREC13BFAKE:rec13b' },
  prod: { Account: PROD_ACCOUNT, Arn: `arn:aws:sts::${PROD_ACCOUNT}:assumed-role/Ignecious/rec13b`, UserId: 'AROAREC13BFAKE:rec13b' },
};

/** Company A's panel sizes in this world (none equals the built-in size of the same level). */
export const A_PANEL: Record<string, number> = { MID: 6, SENIOR: 7, LEAD: 5 };
/** The built-in panel sizes (lambda/shared/recruitment-settings.mjs DEFAULTS.PANEL_CONFIG), as the spec's fallback (rule 13). */
export const BUILT_IN_PANEL: Record<string, number> = { JUNIOR: 2, MID: 3, SENIOR: 4 };
/** What the older, inactive versions hold (the script must never take these). */
export const INACTIVE_CRITERIA = [{ key: 'inactiveOnly', label: 'Inactive version only' }];
export const INACTIVE_PANEL = { MID: 9, SENIOR: 9, LEAD: 9, JUNIOR: 9, GRADUATE: 9 };
/** The code's own criteria (DEFAULTS.SCORING_WEIGHTS.defaultCriteria of lambda/shared/recruitment-settings.mjs), written out, not imported:
 *  rule 13 falls back to them for a company with no saved settings of its own. */
export const CODE_CRITERIA = [
  { key: 'technical', label: 'Technical' },
  { key: 'communication', label: 'Communication' },
  { key: 'culturalFit', label: 'Cultural fit' },
  { key: 'problemSolving', label: 'Problem solving' },
];

const HM = SUB.hmA;
const HM2 = SUB.hm2A;

/**
 * One legacy candidate of the fixture. `title`, `level`, `department`, `hm` are stored as given (undefined: the field is not on the
 * row). `stage` is currentStage; `extra` adds fields (an old outcome's status). `applied` and `created` are appliedDate and createdAt
 * (undefined: not on the row).
 */
export type Legacy = { id: string; company: string; title?: string; level?: string; department?: string; hm?: string; stage: string; applied?: string; created?: string; extra?: Record<string, any>; gsiCompany?: string };

/** Ids sort in the order written here (the role takes the first title spelling in id order, rule 11). */
export const L = {
  // G1 Driver, MID, Depot, hmA: three spellings; Hired with open ones, so the role is OPEN. The oldest date is L02's createdAt.
  driver1: 'CAND-13BREC13B01DRIVERAAAAA1',
  driver2: 'CAND-13BREC13B02DRIVERAAAAA1',
  driver3: 'CAND-13BREC13B03DRIVERAAAAA1',
  // G2 Packer, SENIOR, Warehouse, hmA: Hired, the old system's rejection, Not hired: the role is CLOSED.
  packer1: 'CAND-13BREC13B04PACKERAAAAA1',
  packer2: 'CAND-13BREC13B05PACKERAAAAA1',
  packer3: 'CAND-13BREC13B06PACKERAAAAA1',
  // G3 and G4 Forklift operator, LEAD, Depot: the same title and level under two hiring managers: two roles.
  forkHm: 'CAND-13BREC13B07FORKLIFTAAA1',
  forkHm2a: 'CAND-13BREC13B08FORKLIFTAAA1',
  forkHm2b: 'CAND-13BREC13B09FORKLIFTAAA1',
  // G5 Trainee clerk, a level not in A's list (GRADUATE), no department, no dates: department empty, panel 3, opened at the run time.
  trainee: 'CAND-13BREC13B10TRAINEEAAAA1',
  // G6 Junior baker, JUNIOR (not in A's list, a built-in level): panel 2, the built-in size.
  junior: 'CAND-13BREC13B11JUNIORAAAAA1',
  // G7 Driver, MID, Fleet, hmA: only the department differs from G1: its own role.
  driverFleet: 'CAND-13BREC13B12DRIVERFLEET1',
  // G8 Driver, SENIOR, Depot, hmA: only the level differs from G1: its own role.
  driverSenior: 'CAND-13BREC13B13DRIVERSENIO1',
  // Left without a role: no hiring manager (no field, then an empty one).
  noHm: 'CAND-13BREC13B14NOHMAAAAAAA1',
  blankHm: 'CAND-13BREC13B15BLANKHMAAAA1',
  // Left without a title: no positionTitle, then a blank one (it has a hiring manager).
  noTitle: 'CAND-13BREC13B16NOTITLEAAAA1',
  blankTitle: 'CAND-13BREC13B17BLANKTITLE1',
  // Already on a role (REC-04's Fleet controller): never touched.
  hasRole: 'CAND-13BREC13B18HASROLEAAAA1',
  // Company B: its own legacy row, and a row of B that A's tenant index key (GSI1PK) points at, with A's hiring manager and G1's values.
  b1: 'CAND-13BREC13B19BBBBBBBBBBB1',
  bInA: 'CAND-13BREC13B20BINAAAAAAAA1',
};
/** A candidate added after the first apply (AC-11): G1's values, another spelling. */
export const LATE = 'CAND-13BREC13B21LATEDRIVERA1';

export const LEGACY: Legacy[] = [
  { id: L.driver1, company: A, title: ' Driver ', level: 'MID', department: 'Depot', hm: HM, stage: 'APPLIED', applied: '2025-02-03T08:00:00.000Z', created: '2025-02-03T08:00:00.000Z' },
  { id: L.driver2, company: A, title: 'driver', level: 'MID', department: 'Depot', hm: HM, stage: 'INTERVIEWING', created: '2025-01-15T08:00:00.000Z' },
  { id: L.driver3, company: A, title: 'DRIVER', level: 'MID', department: 'Depot', hm: HM, stage: 'HIRED', applied: '2025-03-01T08:00:00.000Z', created: '2025-03-01T08:00:00.000Z' },
  { id: L.packer1, company: A, title: 'Packer', level: 'SENIOR', department: 'Warehouse', hm: HM, stage: 'HIRED', applied: '2024-06-01T08:00:00.000Z', created: '2024-06-02T08:00:00.000Z' },
  { id: L.packer2, company: A, title: 'Packer', level: 'SENIOR', department: 'Warehouse', hm: HM, stage: 'EVALUATION', applied: '2024-05-01T08:00:00.000Z', created: '2024-05-02T08:00:00.000Z', extra: { status: 'REJECTED', evaluationCompletedAt: '2024-05-20T08:00:00.000Z' } },
  { id: L.packer3, company: A, title: 'Packer', level: 'SENIOR', department: 'Warehouse', hm: HM, stage: 'NOT_HIRED', applied: '2024-07-01T08:00:00.000Z', created: '2024-07-01T08:00:00.000Z', extra: { not_hired_reason: 'WITHDREW' } },
  { id: L.forkHm, company: A, title: 'Forklift operator', level: 'LEAD', department: 'Depot', hm: HM, stage: 'SCREENING', applied: '2025-04-01T08:00:00.000Z', created: '2025-04-01T08:00:00.000Z' },
  { id: L.forkHm2a, company: A, title: 'Forklift operator', level: 'LEAD', department: 'Depot', hm: HM2, stage: 'OFFER', applied: '2025-04-02T08:00:00.000Z', created: '2025-04-02T08:00:00.000Z' },
  { id: L.forkHm2b, company: A, title: 'Forklift operator', level: 'LEAD', department: 'Depot', hm: HM2, stage: 'APPLIED', applied: '2025-04-03T08:00:00.000Z', created: '2025-04-03T08:00:00.000Z' },
  { id: L.trainee, company: A, title: 'Trainee clerk', level: 'GRADUATE', hm: HM2, stage: 'APPLIED' },
  { id: L.junior, company: A, title: 'Junior baker', level: 'JUNIOR', department: 'Bakery', hm: HM, stage: 'APPLIED', applied: '2025-05-01T08:00:00.000Z', created: '2025-05-01T08:00:00.000Z' },
  { id: L.driverFleet, company: A, title: 'Driver', level: 'MID', department: 'Fleet', hm: HM, stage: 'APPLIED', applied: '2025-06-01T08:00:00.000Z', created: '2025-06-01T08:00:00.000Z' },
  { id: L.driverSenior, company: A, title: 'Driver', level: 'SENIOR', department: 'Depot', hm: HM, stage: 'APPLIED', applied: '2025-06-02T08:00:00.000Z', created: '2025-06-02T08:00:00.000Z' },
  { id: L.noHm, company: A, title: 'Driver', level: 'MID', department: 'Depot', stage: 'APPLIED', applied: '2025-01-01T08:00:00.000Z', created: '2025-01-01T08:00:00.000Z' },
  { id: L.blankHm, company: A, title: 'Driver', level: 'MID', department: 'Depot', hm: '', stage: 'APPLIED', applied: '2025-01-01T08:00:00.000Z', created: '2025-01-01T08:00:00.000Z' },
  { id: L.noTitle, company: A, level: 'MID', department: 'Depot', hm: HM, stage: 'APPLIED', applied: '2025-01-01T08:00:00.000Z', created: '2025-01-01T08:00:00.000Z' },
  { id: L.blankTitle, company: A, title: '   ', level: 'MID', department: 'Depot', hm: HM, stage: 'APPLIED', applied: '2025-01-01T08:00:00.000Z', created: '2025-01-01T08:00:00.000Z' },
  { id: L.hasRole, company: A, title: 'Driver', level: 'MID', department: 'Depot', hm: HM, stage: 'APPLIED', applied: '2025-01-01T08:00:00.000Z', created: '2025-01-01T08:00:00.000Z', extra: { role_id: R.fleet } },
  { id: L.b1, company: B, title: 'Driver', level: 'MID', department: 'Depot', hm: SUB.hmB, stage: 'APPLIED', applied: '2025-01-01T08:00:00.000Z', created: '2025-01-01T08:00:00.000Z' },
  { id: L.bInA, company: B, title: 'Driver', level: 'MID', department: 'Depot', hm: HM, stage: 'APPLIED', applied: '2025-01-01T08:00:00.000Z', created: '2025-01-01T08:00:00.000Z', gsiCompany: A },
];
export const LATE_ROW: Legacy = { id: LATE, company: A, title: 'Driver ', level: 'MID', department: 'Depot', hm: HM, stage: 'APPLIED', applied: '2024-01-01T08:00:00.000Z', created: '2024-01-01T08:00:00.000Z' };

/** Personal details on every legacy row; none may reach the script's output. Spaced and unspaced numbers. */
export const PERSONAL = { phone: '+27 82 555 0133', idNumber: '9001015800087', firstName: 'Nomsa', lastName: 'Thirteenbee' };
const emailOf = (id: string) => `nomsa.${id.slice(-8).toLowerCase()}@example.test`;

/** A legacy candidate SAGA row (today's stored shape, support/rec-04/world.ts saga), with the fields above present or left out. */
export function legacyRow(c: Legacy): Row {
  const base = plain(saga(c.id, PERSONAL.firstName, PERSONAL.lastName, c.company, c.hm ?? 'drop', {
    currentStage: c.stage, positionTitle: c.title ?? 'drop', positionLevel: c.level ?? 'drop', department: c.department ?? 'drop',
    appliedDate: c.applied ?? 'drop', createdAt: c.created ?? 'drop', email: emailOf(c.id), phone: PERSONAL.phone, idNumber: PERSONAL.idNumber,
    ...(c.extra ?? {}),
  }));
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(base)) if (v !== 'drop') out[k] = v;
  if (c.hm === undefined) delete out['hiringManagerId'];
  if (c.gsiCompany) out['GSI1PK'] = `TENANT#${c.gsiCompany}`;
  return av(out);
}
/** An interview row under a legacy candidate (not a SAGA row: the script never reads or writes it). */
function legacyInterview(id: string): Row {
  return av({ PK: `CANDIDATE#${id}`, SK: 'INTERVIEW#iv-rec13b-1', interviewId: 'iv-rec13b-1', candidateId: id, tenant_id: A, tenantId: A, interviewType: 'PHONE_SCREEN', status: 'COMPLETED', scheduledAt: '2025-02-10T09:00:00.000Z', panelMemberIds: [SUB.panelA], createdAt: '2025-02-09T09:00:00.000Z' });
}

/** The world (see the top of this file). Each call hands back its own copy. */
let cached: Tables | undefined;
export function world(): Tables {
  if (!cached) {
    let t = world13();
    t = withSettings(t, A, { PANEL_CONFIG: { ...(settingOf(t, A, 'PANEL_CONFIG') as Record<string, any>), panelSize: A_PANEL } });
    // Older, inactive versions (v9) of two settings, with other values.
    const cfg = rowsOf(t, TABLE.config);
    const inactive = (type: string, data: Record<string, any>) => {
      const active = cfg.find((r) => r['PK'] === `TENANT#${A}` && r['configType'] === type && r['isActive'] !== false)!;
      const { GSI1PK: _g, GSI1SK: _s, ...rest } = active;
      return av({ ...rest, SK: `CONFIG#${type}#v9`, version: 9, isActive: false, data: { ...active['data'], ...data } });
    };
    t[TABLE.config] = [...(t[TABLE.config] ?? []), inactive('SCORING_WEIGHTS', { defaultCriteria: INACTIVE_CRITERIA }), inactive('PANEL_CONFIG', { panelSize: INACTIVE_PANEL })];
    // Only this card's legacy rows have no role_id.
    t[TABLE.state] = (t[TABLE.state] ?? []).filter((r) => { const p = plain(r); return !(p['SK'] === 'SAGA' && !p['role_id']); });
    t[TABLE.state] = [...t[TABLE.state]!, ...LEGACY.map(legacyRow), legacyInterview(L.driver1)];
    cached = t;
  }
  return structuredClone(cached);
}

/** The same world, but company A has no saved SCORING_WEIGHTS and no PANEL_CONFIG (no active row, no inactive one): rule 13's code fallback. */
export function noSettingsWorld(): Tables {
  const t = world();
  t[TABLE.config] = (t[TABLE.config] ?? []).filter((r) => { const p = plain(r); return !(p['PK'] === `TENANT#${A}` && ['SCORING_WEIGHTS', 'PANEL_CONFIG'].includes(String(p['configType']))); });
  return t;
}

// ---------------------------------------------------------------- what the spec says the result is (rules 11 to 14)

/** The group key's title: trimmed, lower case (rule 11). */
export const groupTitle = (s: string) => s.trim().toLowerCase();
/** Rule 13: role-legacy-<first 26 hex of SHA-256 of tenant_id, title in lower case, level, department, hiring manager, joined by "\n">. */
export function legacyRoleId(tenant: string, title: string, level: string, department: string, hm: string): string {
  return `role-legacy-${createHash('sha256').update([tenant, groupTitle(title), level, department, hm].join('\n')).digest('hex').slice(0, 26)}`;
}
const CLOSED_STAGES = new Set(['HIRED', 'NOT_HIRED']);
/** The stage a row reads as (REC-03 normaliseStage, written out for this fixture's stages: an old outcome is Not hired). */
const stageOf = (c: Legacy) => (c.extra?.['status'] === 'REJECTED' ? 'NOT_HIRED' : ({ INTERVIEWING: 'INTERVIEW', EVALUATION: 'INTERVIEW' } as Record<string, string>)[c.stage] ?? c.stage);
export const OPEN_STAGES = ['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER'];

export type Group = { id: string; job_title: string; level: string; department: string; hm: string; members: string[]; status: 'OPEN' | 'CLOSED'; opened_at?: string; panel: number; open: number };
/** The groups of company A's attachable legacy rows (A's rows with a hiring manager, a title and no role), in the fixture. */
export function groupsOf(rows: Legacy[], tenant = A): Group[] {
  const attachable = rows.filter((c) => c.company === tenant && c.hm && c.title && c.title.trim() && !c.extra?.['role_id']).sort((a, b) => a.id.localeCompare(b.id));
  const out = new Map<string, Group>();
  for (const c of attachable) {
    const key = [groupTitle(c.title!), c.level, c.department ?? '', c.hm].join('\n');
    const g = out.get(key) ?? { id: legacyRoleId(tenant, c.title!, c.level!, c.department ?? '', c.hm!), job_title: c.title!.trim(), level: c.level!, department: c.department ?? '', hm: c.hm!, members: [], status: 'CLOSED', opened_at: undefined, panel: A_PANEL[c.level!] ?? BUILT_IN_PANEL[c.level!] ?? 3, open: 0 };
    g.members.push(c.id);
    if (!CLOSED_STAGES.has(stageOf(c))) g.status = 'OPEN';
    if (OPEN_STAGES.includes(stageOf(c))) g.open += 1;
    const when = c.applied ?? c.created;
    if (when && (!g.opened_at || when < g.opened_at)) g.opened_at = when;
    out.set(key, g);
  }
  return [...out.values()];
}
export const GROUPS = groupsOf(LEGACY);
export const groupOf = (candidate: string) => GROUPS.find((g) => g.members.includes(candidate))!;
/** The counts the spec names (AC-9), for the whole fixture before any apply. */
export const COUNTS = {
  open: GROUPS.filter((g) => g.status === 'OPEN').length,
  close: GROUPS.filter((g) => g.status === 'CLOSED').length,
  attach: GROUPS.reduce((n, g) => n + g.members.length, 0),
  noRole: LEGACY.filter((c) => c.company === A && !c.hm && !c.extra?.['role_id']).length,
  noTitle: LEGACY.filter((c) => c.company === A && c.hm && !(c.title && c.title.trim()) && !c.extra?.['role_id']).length,
};
/** The five count labels (D-T-13B.3): each printed as "<label>: <number>" on its own line. */
export const LABELS = { open: 'roles to open', close: 'roles to close', attach: 'candidates to attach', noRole: 'left without a role', noTitle: 'left without a title' } as const;
export function countsIn(output: string): Partial<Record<keyof typeof LABELS, number>> {
  const out: Partial<Record<keyof typeof LABELS, number>> = {};
  for (const [k, label] of Object.entries(LABELS)) {
    const m = new RegExp(`^\\s*${label}\\s*:\\s*(\\d+)\\s*$`, 'im').exec(output);
    if (m) out[k as keyof typeof LABELS] = Number(m[1]);
  }
  return out;
}

// ---------------------------------------------------------------- running the script

const FAKE_AWS = join(__dirname, '..', 'rec-14', 'fake-aws');
/** The global secondary indexes Terraform declares (as support/rec-14/lambda-harness.ts reads them). */
function terraformIndexes(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const dir of [join(REPO, 'infra'), join(REPO, 'talent-flow-infra')]) {
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.tf'))) {
      const text = readFileSync(join(dir, f), 'utf8');
      for (const m of text.matchAll(/global_secondary_index\s*\{([^}]*)\}/g)) {
        const name = /name\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        const hash = /hash_key\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        const range = /range_key\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        if (name && hash) out[name] = range ? [hash, range] : [hash];
      }
    }
  }
  return out;
}
const INDEXES = terraformIndexes();

export type ScriptRun = { code: number; stdout: string; stderr: string; output: string; tables: Tables; calls: any[]; writes: any[]; aws: any[] };
export type ScriptWorld = { tables: Tables; sts?: { Account: string; Arn: string; UserId?: string }; fail?: Failure; flipOnUpdate?: { table: string; set: Row } };
/**
 * Runs the attach script once in a fresh process against the fake AWS: exit code, output, every call and the world after.
 * `sts` is who the sign-in is (dev by default). The aws command on the script's PATH is the fake's (it answers sts get-caller-identity only).
 */
export function attach(args: string[], w: ScriptWorld): ScriptRun {
  const dir = mkdtempSync(join(tmpdir(), 'rec-13b-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify({
    indexes: INDEXES, tables: structuredClone(w.tables), secrets: {}, pageSize: 3, queryPageSize: 2, cognito: { users: [] }, sts: w.sts ?? STS.dev,
    ...(w.fail ? { fail: w.fail } : {}), ...(w.flipOnUpdate ? { flipOnUpdate: structuredClone(w.flipOnUpdate) } : {}),
  }));
  let code = 0;
  let stdout = '';
  let stderr = '';
  try {
    stdout = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'script-run.mjs'), SCRIPT, ...args], {
      cwd: dir, encoding: 'utf8', timeout: 60_000, maxBuffer: 32 * 1024 * 1024,
      env: { PATH: `${join(FAKE_AWS, 'bin')}:${process.env['PATH'] ?? ''}`, TEN03_WORLD: worldFile, TEN03_WORLD_OUT: join(dir, 'after.json'), AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'rec13b-fake', AWS_SECRET_ACCESS_KEY: 'rec13b-fake' },
    });
  } catch (e: any) {
    code = typeof e.status === 'number' ? e.status : 1;
    stdout = String(e.stdout ?? '');
    stderr = String(e.stderr ?? '');
  }
  const after = existsSync(join(dir, 'after.json')) ? JSON.parse(readFileSync(join(dir, 'after.json'), 'utf8')) : { tables: w.tables, calls: [] };
  const calls = (after.calls ?? []) as any[];
  const aws = calls.filter((c) => c.service !== 'log');
  const writes = aws.filter((c) => (c.service === 'dynamodb' && /PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems/.test(c.op)) || !['dynamodb', 'sts'].includes(c.service));
  return { code, stdout, stderr, output: `${stdout}\n${stderr}`, tables: after.tables as Tables, calls, writes, aws };
}
/** The calls that read or write a table (DynamoDB only). */
export const tableCalls = (r: ScriptRun) => r.aws.filter((c) => c.service === 'dynamodb');

// ---------------------------------------------------------------- readers

export const sagaRaw = (t: Tables, id: string) => (t[TABLE.state] ?? []).find((r) => (r['PK'] as any)?.S === `CANDIDATE#${id}` && (r['SK'] as any)?.S === 'SAGA');
export const sagaOf = (t: Tables, id: string) => plain(sagaRaw(t, id));
export const roleRaw = (t: Tables, tenant: string, id: string) => (t[ROLES_TABLE] ?? []).find((r) => (r['pk'] as any)?.S === `TENANT#${tenant}` && (r['sk'] as any)?.S === `ROLE#${id}`);
export const roleOf = (t: Tables, tenant: string, id: string) => (roleRaw(t, tenant, id) ? plain(roleRaw(t, tenant, id)) : undefined);
/** Every row of every table, as JSON by table, to compare two worlds. */
export const snapshot = (t: Tables) => Object.fromEntries(Object.keys(t).sort().map((k) => [k, (t[k] ?? []).map((r) => JSON.stringify(r)).sort()]));
/** Rows that differ between two worlds: "<table> <key>" for each row changed, added or removed. */
export function changedRows(before: Tables, after: Tables): string[] {
  const out: string[] = [];
  const keyOf = (tb: string, x: Row) => { const p = plain(x); return `${tb} ${p['pk'] ?? p['PK'] ?? p['idempotencyKey'] ?? ''} ${p['sk'] ?? p['SK'] ?? ''}`.trim(); };
  for (const tb of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const was = new Map((before[tb] ?? []).map((x) => [keyOf(tb, x), JSON.stringify(x)]));
    const now = new Map((after[tb] ?? []).map((x) => [keyOf(tb, x), JSON.stringify(x)]));
    for (const [k, v] of now) if (was.get(k) !== v) out.push(was.has(k) ? k : `added: ${k}`);
    for (const k of was.keys()) if (!now.has(k)) out.push(`removed: ${k}`);
  }
  return out.sort();
}
/** A world with one more legacy row. */
export function withRow(t: Tables, c: Legacy): Tables {
  const out = structuredClone(t);
  out[TABLE.state] = [...(out[TABLE.state] ?? []), legacyRow(c)];
  return out;
}
/** A world with a row of the roles table removed. */
export function withoutRole(t: Tables, tenant: string, id: string): Tables {
  const out = structuredClone(t);
  out[ROLES_TABLE] = (out[ROLES_TABLE] ?? []).filter((r) => !((r['pk'] as any)?.S === `TENANT#${tenant}` && (r['sk'] as any)?.S === `ROLE#${id}`));
  return out;
}

// ---------------------------------------------------------------- the role routes (REC-04, as step A's tests call them)

export const listRoles = (who: (typeof C)[keyof typeof C], t: Tables) => call13(ROUTE13.list, who, {}, t);
export const oneRole = (who: (typeof C)[keyof typeof C], id: string, t: Tables) => call13(ROUTE13.one, who, { id }, t);

// ---------------------------------------------------------------- the dev rows (rule 16): support/rec-13b/dev-ids.json

export type DevRow = { id: string; firstName: string; lastName: string; email: string; title: string; level: string; department: string; stage: string; hm: string | null; applied: string };
export type DevIds = { _note: string; tenant: string; hiringManagerId: string; candidates: Record<'open1' | 'open2' | 'hired' | 'noHm', DevRow> };
export const devIds = (): DevIds => JSON.parse(readFileSync(join(__dirname, 'dev-ids.json'), 'utf8'));
/** The two roles the dev apply makes in company C (rule 13, worked out from dev-ids.json). */
export function devRoles(ids = devIds()) {
  const r = (x: DevRow) => legacyRoleId(ids.tenant, x.title, x.level, x.department, x.hm!);
  return { open: r(ids.candidates.open1), closed: r(ids.candidates.hired) };
}
