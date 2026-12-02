import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LAMBDA, REPO, type Row, type Tables } from '../rec-03/lambda-harness';
import { OLD_NAMES, SIX } from '../rec-03/move';
import { av, plain } from '../rec-04/world';

/**
 * REC-03.3 (NH-257): stored time limits and alert rules use the six stages. Spec /mnt/project-files/onboarding-cards/specs/REC-03.3.md.
 * Nothing here is application code: the fixtures, a runner for the fold script, and readers.
 *
 * The fold script runs once per call in a fresh Node process against REC-03's fake AWS (support/rec-03/fake-aws, used as it is): the
 * script's DynamoDB and STS calls go to the fake; on its PATH it finds the stand-in `aws` command of ./aws-cli.cjs, which answers
 * `aws sts get-caller-identity` from world.sts (as REC-03's does) and also writes down each call, so a test can tell whether the
 * account was asked. Nothing reaches AWS.
 */
export { REPO, LAMBDA, OLD_NAMES, SIX, av, plain };
export type { Row, Tables };

export const FOLD_SCRIPT = join(REPO, 'scripts', 'recruitment', 'fold-stage-limits.mjs');
export const SETTINGS_FILE = join(LAMBDA, 'shared', 'recruitment-settings.mjs');
export const RULES_FILE = join(LAMBDA, 'shared', 'intelligence-rules.mjs');
export const STAGES_FILE = join(LAMBDA, 'shared', 'recruitment-stages.mjs');
export const CONFIG = 'talent-flow-config';

export const DEV_ACCOUNT = '424556617428';
export const PROD_ACCOUNT = '937137806477';
export type Sts = { Account?: string; Arn: string; UserId?: string };
export const DEV_STS: Sts = { Account: DEV_ACCOUNT, Arn: `arn:aws:sts::${DEV_ACCOUNT}:assumed-role/pepla-dev-operator/rec033`, UserId: 'AROAREC033DEV:rec033' };
export const PROD_STS: Sts = { Account: PROD_ACCOUNT, Arn: `arn:aws:sts::${PROD_ACCOUNT}:assumed-role/naleko-prod-operator/rec033`, UserId: 'AROAREC033PROD:rec033' };
/** An account that is neither dev nor prod (a personal sandbox). */
export const OTHER_STS: Sts = { Account: '111122223333', Arn: 'arn:aws:sts::111122223333:assumed-role/sandbox/rec033', UserId: 'AROAREC033OTHER:rec033' };

// ---------------------------------------------------------------- fold fixtures (AC-1)

/** AC-1 "old-only": the spec's fixture. Every key an old name. */
export const OLD_ONLY = { APPLICATION_REVIEW: 24, PHONE_SCREENING: 30, TECHNICAL_INTERVIEW: 60, PANEL_INTERVIEW: 100, OFFER_DELIVERY: 72 };
export const OLD_ONLY_FOLDED = { APPLIED: 24, SCREENING: 30, INTERVIEW: 100, OFFER: 72 };
/** The keys of a stored SLA_THRESHOLDS that are not stages (the Standard pack's, REC-17's, and one a company may hold that no card knows). */
export const NOT_STAGES = {
  stageLimitHours: { JUNIOR: 72, MID: 72, SENIOR: 72 }, riskPoints: [50, 75, 100], engagementLimitDays: 7, feedbackDueHours: 48,
  interviewMissedAfterHours: 24, offerExpiryWarningDays: 3, quietAfterDays: 5, strongScoreAtLeast: 4.0,
};

// ---------------------------------------------------------------- the old seed's rules, as it stored them (AC-5)

/**
 * The three live rules of the old seed (lambda/seed-intelligence-rules/seed-intelligence-rules.js at cf9a789, which this card removes) that
 * name stages, copied here word for word, so the tests still have them after the file is gone. Targets TA, HM and IT reach nobody
 * (lambda/shared/recipients.mjs), and their action types are the old seed's.
 */
export const OLD_STAGE_RULE = {
  id: 'RULE-STAGE-001', name: 'Candidate Stalled in Stage', enabled: true, severity: 'MEDIUM', category: 'Candidate Lifecycle', targetRoles: ['TA', 'HM'],
  description: 'Candidate has been in current stage longer than expected. Process may be bottlenecked.',
  conditions: [
    { signal: 'DAYS_IN_CURRENT_STAGE', operator: 'greaterThan', value: 10 },
    { signal: 'CANDIDATE_STAGE', operator: 'notIn', value: ['OFFER', 'ACCEPTED', 'ONBOARDING'] },
  ],
  action: { type: 'NOTIFY_STAGE_STALLED', cooldown: 72 },
};
export const OLD_ONBOARD_RULE = {
  id: 'RULE-ONBOARD-001', name: 'Onboarding Preparation Incomplete', enabled: true, severity: 'MEDIUM', category: 'IT Provisioning', targetRoles: ['IT', 'HM'],
  description: 'Onboarding readiness score is low with start date approaching.',
  conditions: [
    { signal: 'ONBOARDING_READINESS', operator: 'lessThan', value: 50 },
    { signal: 'DAYS_TO_START_DATE', operator: 'lessThanOrEqual', value: 7 },
    { signal: 'CANDIDATE_STAGE', operator: 'in', value: ['ACCEPTED', 'ONBOARDING'] },
  ],
  action: { type: 'NOTIFY_ONBOARDING_PREP_NEEDED', cooldown: 24 },
};
export const OLD_PANEL_RULE = {
  id: 'RULE-PANEL-001', name: 'Split Panel - Document Rationale', enabled: true, severity: 'HIGH', category: 'HM Decision Support', targetRoles: ['HM'],
  description: 'Panel has strong disagreement (STRONG_YES and STRONG_NO). Requires documented rationale for final decision (compliance/governance).',
  conditions: [
    { signal: 'PANEL_SPLIT_FLAG', operator: 'equals', value: true },
    { signal: 'CANDIDATE_STAGE', operator: 'in', value: ['EVALUATION', 'OFFER'] },
  ],
  action: { type: 'REQUIRE_RATIONALE_DOCUMENTATION', cooldown: 168, acknowledgeOnly: true },
};
export const OLD_SEED_RULES = () => structuredClone([OLD_STAGE_RULE, OLD_ONBOARD_RULE, OLD_PANEL_RULE]);
/** The words of the stored names that must never newly show as a tile title. */
export const UNAPPROVED_TITLES = ['Onboarding Preparation Incomplete', 'Split Panel - Document Rationale'];
/** The shape rec-ui-06.1's world gives RULE-PANEL-001, with an old stage name: a rule whose targets reach real people (AC-5). */
export const panelRuleForHr = (stages: string[] = ['EVALUATION'], id = 'RULE-PANEL-001') => ({
  id, name: 'Panel split', enabled: true, severity: 'HIGH', targetRoles: ['HR_RECRUITMENT'],
  conditions: [{ signal: 'PANEL_SPLIT_FLAG', operator: 'equals', value: true }, { signal: 'CANDIDATE_STAGE', operator: 'in', value: stages }],
  action: { type: 'NOTIFY', cooldown: 72 },
});

// ---------------------------------------------------------------- settings rows

/** One stored settings version, as manageTalentFlowConfig writes it (GSI1 keys only on the active one). */
export function configRow(c: string, type: string, version: number, data: unknown, active: boolean, extra: Record<string, unknown> = {}): Row {
  return av({
    PK: `TENANT#${c}`, SK: `CONFIG#${type}#v${version}`, ...(active ? { GSI1PK: `TENANT#${c}#ACTIVE`, GSI1SK: `CONFIG#${type}` } : {}),
    tenant_id: c, configType: type, version, isActive: active, data: data as any, createdAt: `2026-11-${String(10 + version).padStart(2, '0')}T08:00:00.000Z`, ...extra,
  });
}
/** Company `c`'s rows of one setting type, as plain values, version order. */
export const versionsOf = (t: Tables, c: string, type = 'SLA_THRESHOLDS'): Record<string, any>[] =>
  (t[CONFIG] ?? []).map(plain).filter((r) => r['PK'] === `TENANT#${c}` && String(r['SK']).startsWith(`CONFIG#${type}#v`)).sort((a, b) => Number(a['version']) - Number(b['version']));
export const activeOf = (t: Tables, c: string, type = 'SLA_THRESHOLDS') => versionsOf(t, c, type).filter((r) => r['GSI1PK'] === `TENANT#${c}#ACTIVE` && r['isActive'] === true);
export const auditsOf = (t: Tables, c: string, type = 'SLA_THRESHOLDS') => (t[CONFIG] ?? []).map(plain).filter((r) => r['PK'] === `TENANT#${c}` && String(r['SK']).startsWith(`AUDIT#${type}#`));
/** Every row of a company (any table), as JSON text in a fixed order: "byte for byte unchanged" compares these. */
export const rowsText = (t: Tables, c: string) => Object.entries(t).map(([table, rows]) => [table, rows.filter((r) => JSON.stringify(r).includes(c)).map((r) => JSON.stringify(r)).sort()]).filter(([, rows]) => rows.length).map((x) => JSON.stringify(x)).join('\n');
/** Company `c`'s active SLA_THRESHOLDS replaced by one version `v` holding `data` (older versions of it removed). */
export function withLimits(t: Tables, c: string, data: Record<string, unknown> | null, version = 1): Tables {
  const out = structuredClone(t);
  const rest = (out[CONFIG] ?? []).filter((r) => { const p = plain(r); return !(p['PK'] === `TENANT#${c}` && String(p['SK']).startsWith('CONFIG#SLA_THRESHOLDS#')); });
  out[CONFIG] = data === null ? rest : [...rest, configRow(c, 'SLA_THRESHOLDS', version, data, true)];
  return out;
}
/** The old names a value names (keys of an object, or strings of a list), whole words only. */
export const oldNamesIn = (text: string) => OLD_NAMES.filter((n) => new RegExp(`(?<![A-Za-z0-9_])${n}(?![A-Za-z0-9_])`).test(text));
/** The six stage codes a text names, whole words only, upper case as stored. */
export const codesIn = (text: string) => SIX.filter((n) => new RegExp(`(?<![A-Za-z0-9_])${n}(?![A-Za-z0-9_])`).test(text));
/** A snapshot's signals changed in place (the tiles read CANDIDATE_STAGE and the other stored signals from it). */
export function withSnapshot(t: Tables, table: string, c: string, cand: string, change: Record<string, unknown>): Tables {
  const out = structuredClone(t);
  let found = 0;
  out[table] = (out[table] ?? []).map((r) => {
    const p = plain(r);
    if (p['PK'] !== `TENANT#${c}#SNAP` || p['SK'] !== `CAND#${cand}`) return r;
    found++;
    return av({ ...p, signals: { ...(p['signals'] ?? {}), ...change } });
  });
  if (found !== 1) throw new Error(`withSnapshot: ${found} snapshot rows for ${cand}`);
  return out;
}

// ---------------------------------------------------------------- the fold script runner

/** The global secondary indexes Terraform declares (as REC-03's harness reads them), so the fake answers the GSI1 query. */
function terraformIndexes(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const dir of [join(REPO, 'infra'), join(REPO, 'talent-flow-infra')]) {
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.tf'))) {
      for (const m of readFileSync(join(dir, f), 'utf8').matchAll(/global_secondary_index\s*\{([^}]*)\}/g)) {
        const name = /name\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        const hash = /hash_key\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        const range = /range_key\s*=\s*"([^"]+)"/.exec(m[1]!)?.[1];
        if (name && hash) out[name] = range ? [hash, range] : [hash];
      }
    }
  }
  return out;
}
const FAKE_AWS = join(__dirname, '..', 'rec-03', 'fake-aws');
export type FoldRun = {
  code: number; stdout: string; stderr: string; tables: Tables; calls: any[];
  /** Every DynamoDB call that writes. */ writes: any[];
  /** Every DynamoDB call (reads and writes). */ ddb: any[];
  /** Each time the script ran the `aws` command line, its arguments. */ cli: string[][];
  /** Each STS call through the SDK. */ sts: any[];
};
/** Runs scripts/recruitment/fold-stage-limits.mjs once with `args`. world.sts is who STS says the caller is; awsFails: the aws command fails. */
export function runFold(args: string[], world: { tables: Tables; sts?: Sts; awsFails?: boolean; env?: Record<string, string>; fail?: { service: 'dynamodb'; ops?: string[]; message: string; name?: string; nth?: number } }): FoldRun {
  const dir = mkdtempSync(join(tmpdir(), 'rec-03.3-fold-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'aws'), `#!/bin/sh\nexec "${process.execPath}" "${join(__dirname, 'aws-cli.cjs')}" "$@"\n`);
  chmodSync(join(bin, 'aws'), 0o755);
  const worldFile = join(dir, 'world.json');
  const log = join(dir, 'aws-cli.log');
  writeFileSync(worldFile, JSON.stringify({
    indexes: terraformIndexes(), tables: structuredClone(world.tables), secrets: {}, pageSize: 3, cognito: { users: [] },
    ...(world.sts ? { sts: world.sts } : {}), ...(world.awsFails ? { awsFails: true } : {}), ...(world.fail ? { fail: world.fail } : {}),
  }));
  let code = 0;
  let stdout = '';
  let stderr = '';
  try {
    stdout = execFileSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'script-run.mjs'), FOLD_SCRIPT, ...args], {
      cwd: dir, encoding: 'utf8', timeout: 60_000, maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: `${bin}:${process.env['PATH'] ?? ''}`, TEN03_WORLD: worldFile, TEN03_WORLD_OUT: join(dir, 'after.json'), REC033_AWS_LOG: log, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'rec033-fake', AWS_SECRET_ACCESS_KEY: 'rec033-fake', ...(world.env ?? {}) },
    });
  } catch (e: any) {
    code = e.status ?? 1;
    stdout = String(e.stdout ?? '');
    stderr = String(e.stderr ?? '');
  }
  const after = existsSync(join(dir, 'after.json')) ? JSON.parse(readFileSync(join(dir, 'after.json'), 'utf8')) : { tables: world.tables, calls: [] };
  const calls = (after.calls ?? []) as any[];
  const ddb = calls.filter((c) => c.service === 'dynamodb');
  const cli = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as string[]) : [];
  return {
    code, stdout, stderr, tables: after.tables as Tables, calls, ddb, cli,
    writes: ddb.filter((c) => /PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems/.test(c.op)),
    sts: calls.filter((c) => c.service === 'sts'),
  };
}
/** Whether the account was asked at all (through the aws command line or the SDK). */
export const askedAccount = (r: FoldRun) => r.cli.some((a) => a[0] === 'sts' && a[1] === 'get-caller-identity') || r.sts.length > 0;
/** The text a run printed (both streams). */
export const printed = (r: FoldRun) => `${r.stdout}\n${r.stderr}`;
export const say = (r: FoldRun) => `exit ${r.code}; printed: ${printed(r).trim().slice(-500)}`;

// ---------------------------------------------------------------- comments out, strings kept (text checks)

export function stripJs(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    const two = src.slice(i, i + 2);
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
    } else if (two === '//') {
      while (i < src.length && src[i] !== '\n') { out += ' '; i++; }
    } else if (two === '/*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end < 0 ? src.length : end + 2;
      out += src.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
    } else { out += c; i++; }
  }
  return out;
}
export const codeOf = (path: string) => (existsSync(path) ? stripJs(readFileSync(path, 'utf8')) : '');

/** AC-7: the dev ids (company C, the seeded rules candidate). */
export const devIds = () => JSON.parse(readFileSync(join(__dirname, 'dev-ids.json'), 'utf8'));
