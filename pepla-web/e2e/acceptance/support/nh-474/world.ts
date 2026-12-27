import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { type Ctx, type Outcome, REPO, REPO_NAME, type Ran, TOKEN, type Trigger, fill, jobEnv, places, readPairs, runStep, runs, testJob } from './workflow';

/**
 * NH-474 · the small world the chooser is tried in.
 *
 *   - sample(): a git repository of about sixty tiny spec files with a develop history of merges, made once per run. The specs are real
 *     Playwright files read by the app's own acceptance config, so "has a dev test" can be answered by Playwright or by reading code.
 *   - choose(): puts this repository's real scripts/ci and workflows over a copy of it, answers GitHub's API from a list of earlier runs,
 *     runs the workflow's own choosing step, then runs both halves with a stand-in `npm` that only writes down what it was given.
 *   - record(): runs the workflow's own record step on two halves' reports. Earlier runs' logs hold the line that step really printed.
 *
 * Nothing here calls GitHub, AWS or any AI service.
 */

export const ACC = 'pepla-web/e2e/acceptance/';
export const S = `${ACC}support/`;

/** The always-run list of the spec (NH-474, "Always-run list"). */
export const ALWAYS = 'ten-01 ten-02 ten-03 ten-04 ten-05 ten-06 ten-07 ten-08 ten-04.2 ten-04.7 ten-06.2 nh-387 nh-388 nh-388-b int-01 be-17 be-17.1 nh-384 nh-252 rec-04 pins mod-01 mod-02 mod-03'.split(' ');
/** Those of them that have a dev test in the main run (spec check S-3). */
export const ALWAYS_RUN = 'ten-01 ten-02 ten-03 ten-05 ten-06 nh-388 int-01 be-17 be-17.1 nh-252 mod-02 mod-03'.split(' ');
/** Their dev tests are only in the split-off steps: the main run's --grep-invert leaves these titles out. */
const SPLIT_OFF: Record<string, [string, string]> = {
  'ten-04': ['TEN-04 Two companies', 'AC-7 @pepla-dev company B walk on pepla-dev'],
  'rec-04': ['REC-04 Roles', 'AC-10 The test logins on pepla-dev @pepla-dev'],
  'mod-01': ['MOD-01 Modules', "AC-10 Today's users unaffected @pepla-dev"],
};
/** Specs with a dev test in the main run, besides the always-run ones. */
const DEV = 'lnk-01 lnk-02 lnk-03 sup-01 pic-01 spc-01 spc-02 spc-03 new-01 imp-01 imp-02 imp-03 dat-01 pth-01 pth-02 pth-03 rec-02 ask-rec-02 cry-01 cry-02 mrg-01 mrg-02 mrg-03 mrg-04 mrg-05 mrg-06 oth-01 oth-02'.split(' ');
export const MAIN_RUN = [...ALWAYS_RUN, ...DEV].sort();

const devSpec = (id: string, extra = ''): string => `import { test } from '@playwright/test';\n${extra}\ntest.describe('${id.toUpperCase()} sample', () => {\n  test('AC-1 @pepla-dev on dev', () => {});\n  test('AC-2 not on dev', () => {});\n});\n`;
const plainSpec = (id: string, extra = ''): string => `import { test } from '@playwright/test';\n${extra}\ntest.describe('${id.toUpperCase()} sample', () => {\n  test('AC-1 not on dev', () => {});\n});\n`;

function specs(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of ALWAYS) out[id] = SPLIT_OFF[id] ? `import { test } from '@playwright/test';\ntest.describe(${JSON.stringify(SPLIT_OFF[id]![0])}, () => {\n  test(${JSON.stringify(SPLIT_OFF[id]![1])}, () => {});\n});\n` : ALWAYS_RUN.includes(id) ? devSpec(id) : plainSpec(id);
  for (const id of DEV) out[id] = devSpec(id);
  // the tag is only talked about: no dev test (as ops-02 on develop)
  out['men-01'] = plainSpec('men-01', "/** The tests tagged @pepla-dev run after a merge. */\nconst noTag = (title: string): boolean => !title.includes('@pepla-dev');\nvoid noTag;");
  // the dev test is written in a support file (as nh-348 on develop)
  out['sup-01'] = "import { register } from './support/sup-01/page';\nregister();\n";
  out['nod-01'] = plainSpec('nod-01', "import './support/nod-01/kit';");
  out['del-01'] = devSpec('del-01');
  // the folder of the dev-ids files has a reader, so only their own rule (C-2) makes them a full run
  out['rec-02'] = devSpec('rec-02', "import './support/ten-04/kit';");
  out['imp-01'] = devSpec('imp-01', "import './support/middle';");
  out['imp-02'] = devSpec('imp-02', "import { shared } from './support/shared';\nvoid shared;");
  out['imp-03'] = devSpec('imp-03', "test.beforeAll(async () => { await import('./support/tool.mjs'); });");
  out['dat-01'] = devSpec('dat-01', "import './support/dat-01/kit';");
  out['pth-01'] = devSpec('pth-01', "import './support/pth-01/kit';");
  out['pth-02'] = devSpec('pth-02', "import { join } from 'node:path';\nconst TABLE = join(__dirname, 'support', 'pth-01', 'table.json');\nvoid TABLE;");
  out['pth-03'] = devSpec('pth-03', "import './support/pth-03/reader';");
  return out;
}
const SUPPORT: Record<string, string> = {
  'shared.ts': 'export const shared = 1;\n',
  'middle.ts': "export { shared } from './shared';\n",
  'tool.mjs': 'export const tool = 1;\n',
  'sup-01/page.ts': "import { test } from '@playwright/test';\nexport function register(): void {\n  test.describe('SUP-01 sample', () => {\n    test('AC-1 @pepla-dev written in a support file', () => {});\n  });\n}\n",
  'nod-01/kit.ts': 'export const kit = 1;\n',
  'dat-01/kit.ts': 'export const kit = 1;\n',
  'dat-01/rows.json': '[]\n',
  'dat-01/logo.png': 'picture\n',
  'pth-01/kit.ts': 'export const kit = 1;\n',
  'pth-01/table.json': '{}\n',
  'pth-03/reader.ts': "export const TABLE = 'pepla-web/e2e/acceptance/support/pth-01/table.json';\n",
  'orphan/notes.txt': 'read by nothing\n',
  'gone/notes.txt': 'read by nothing\n',
  'ten-04/kit.ts': 'export const kit = 1;\n',
  'ten-04/dev-ids.json': '{}\n',
  'ten-04/dev-ids-b.json': '{}\n',
};

/** Rule 8's named files: each one alone means everything runs, although each is also linked to a spec with a dev test. */
export const FULL_FILES = [
  '.github/workflows/app-e2e-dev.yml', '.github/workflows/app-e2e-dev-nightly.yml', '.github/workflows/deploy-lambdas.yml', 'scripts/ci/pick-dev-specs.py',
  'scripts/ci/seed-dev.py', 'scripts/ci/seed-dev-files.py', 'scripts/ci/cleanup-dev-e2e.py', 'scripts/ci/reset-dev-rec04.py', 'scripts/ci/reset-dev-persona.py',
  'scripts/ci/load-e2e-logins.py', 'scripts/ci/dev-frontend-env.sh', 'scripts/ci/dev-web-address.sh', 'scripts/ci/deploy-web-dev.sh',
  `${ACC}playwright.config.ts`, 'pepla-web/package.json', 'pepla-web/package-lock.json', 'pepla-web/angular.json', 'pepla-web/tsconfig.json', 'pepla-web/tsconfig.app.json',
];
/** Rule 7's ignored files. A merge once linked them all to spc-03, so a chooser that does not ignore them picks it. */
export const IGNORED = [
  'README.md', 'lambda/README.md', 'docs/onboarding/flow.md', 'docs/images/flow.png', 'pepla-web/help/media/sign-in/hr-signs-in-phone.webm', 'pepla-web/help/media/sign-in/01-sign-in-page-desktop.png',
  'pepla-web/e2e/journeys/sign-in.e2e.ts', 'pepla-web/e2e/parity/kit.ts', `${ACC}allow/nh-400.json`, `${ACC}cards/nh-400.md`, 'bootstrap/dev/main.tf',
  '.github/workflows/ci.yml', '.github/workflows/pepla-web.yml', 'scripts/ci/test_pick_acceptance_specs.py', 'scripts/ci/pick-acceptance-specs.py', 'scripts/ci/acceptance-spec-seconds.json',
  'scripts/ci/check-ai-guard.py', 'scripts/ci/check-permissions.py', 'scripts/ci/check-lambda-settings.py', 'scripts/ci/check-rule-slips.py', 'scripts/ci/check-tf-duplicates.py',
  'scripts/ci/check-prevent-destroy.py', 'scripts/ci/permission-check-exceptions.txt', 'scripts/ci/show-feedback-due.py', 'scripts/ci/time-hire-reads.py',
];
const APP = 'pepla-web/src/app/';

/** The changes that are looked at one at a time, by name: the files one merge touches. */
const CHANGES: Record<string, string[]> = {
  linked: [`${APP}a.ts`],
  viaSupportTest: [`${APP}c.ts`],
  appPicture: ['pepla-web/public/logo.png'],
  specOnly: [`${ACC}spc-01.spec.ts`],
  selfLinked: [`${APP}new.ts`, `${ACC}new-01.spec.ts`],
  prefix: [`${ACC}rec-02.spec.ts`],
  ignored: IGNORED,
  sharedSupport: [`${S}shared.ts`],
  lazySupport: [`${S}tool.mjs`],
  dataSupport: [`${S}dat-01/rows.json`],
  pictureSupport: [`${S}dat-01/logo.png`],
  namedSupport: [`${S}pth-01/table.json`],
  noDevSupport: [`${S}nod-01/kit.ts`],
  mentionOnly: [`${APP}b.ts`],
  noDevOnly: [`${APP}d.ts`],
  cardNameOnly: [`${APP}e.ts`],
  unlinked: [`${APP}never-seen.ts`],
  unlinkedPicture: ['pepla-web/public/never-seen.png'],
  oneOfTwo: [`${APP}a.ts`, `${APP}d.ts`],
  terraformApply: ['.github/workflows/terraform-apply.yml'],
  orphanSupport: [`${S}orphan/notes.txt`],
  devIds: [`${S}ten-04/dev-ids.json`],
  devIdsB: [`${S}ten-04/dev-ids-b.json`],
  ...Object.fromEntries(FULL_FILES.map((f) => [`full:${f}`, [f]])),
};

export type Sample = { dir: string; sha: Record<string, string> };
let made: Sample | undefined;

/** The sample repository, made on first use. Every key of `sha` is one step of develop's first-parent line, except `side`. */
export function sample(): Sample {
  if (made) return made;
  const dir = mkdtempSync(join(tmpdir(), 'nh-474-sample-'));
  const env = { PATH: process.env['PATH'] ?? '', HOME: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Sample', GIT_AUTHOR_EMAIL: 'sample@example.invalid', GIT_COMMITTER_NAME: 'Sample', GIT_COMMITTER_EMAIL: 'sample@example.invalid' };
  let clock = Date.parse('2026-12-20T06:00:00Z');
  const git = (...a: string[]): string => {
    clock += 1000;
    const at = new Date(clock).toISOString();
    return execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'gc.auto=0', ...a], { cwd: dir, env: { ...env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  };
  const sha: Record<string, string> = {};
  const put = (f: string, text: string): void => {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), text);
  };
  let n = 0;
  /** A change that keeps the file valid: code and specs get a comment line, data and the rest a blank line. */
  const touch = (f: string): void => {
    const was = existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : '';
    put(f, was + (/\.(ts|mjs)$/.test(f) ? `// change ${++n}\n` : /\.(json|png|webm)$/.test(f) ? `${was ? '' : '{}'}${' '.repeat(++n)}\n` : `# change ${++n}\n`));
  };
  /** One merge into develop, as GitHub makes it: each entry of `commits` is one commit on the branch. */
  const merge = (key: string, commits: string[][], subject = `Merge pull request from feat/${key.replace(/[^\w-]/g, '-')}`): void => {
    git('checkout', '-q', '-b', 'work');
    for (const files of commits) {
      for (const f of files) touch(f);
      git('add', '-A', '-f');
      git('commit', '-q', '-m', 'a change');
    }
    git('checkout', '-q', 'develop');
    git('merge', '-q', '--no-ff', '-m', subject, 'work');
    git('branch', '-q', '-D', 'work');
    sha[key] = git('rev-parse', 'HEAD');
  };

  git('init', '-q', '-b', 'develop');
  // the files first and the specs in a commit of their own, so the start links nothing to anything
  for (const f of ['pepla-web/package.json', 'pepla-web/angular.json', `${ACC}playwright.config.ts`]) put(f, readFileSync(join(REPO, f), 'utf8'));
  put('pepla-web/package-lock.json', '{}\n');
  put('pepla-web/tsconfig.json', '{}\n');
  put('pepla-web/tsconfig.app.json', '{}\n');
  put('.gitignore', 'node_modules\n.output\n');
  for (const [f, text] of Object.entries(SUPPORT)) put(S + f, text);
  for (const f of ['a', 'b', 'c', 'd', 'e', 'f']) put(`${APP}${f}.ts`, `export const ${f} = 1;\n`);
  git('add', '-A', '-f');
  git('commit', '-q', '-m', 'the app');
  for (const [id, text] of Object.entries(specs())) put(`${ACC}${id}.spec.ts`, text);
  git('add', '-A', '-f');
  git('commit', '-q', '-m', 'the specs');
  sha['base'] = git('rev-parse', 'HEAD');

  // what links files to specs: the merge, not the single commits inside it, and every merge that touched the file
  merge('linkA1', [[`${ACC}lnk-01.spec.ts`], [`${APP}a.ts`]]);
  merge('linkA2', [[`${APP}a.ts`, `${ACC}lnk-02.spec.ts`]]);
  merge('linkB', [[`${APP}b.ts`, `${ACC}men-01.spec.ts`]]);
  merge('linkC', [[`${APP}c.ts`, `${ACC}sup-01.spec.ts`]]);
  merge('linkD', [[`${APP}d.ts`, `${ACC}nod-01.spec.ts`]]);
  merge('linkE', [[`${APP}e.ts`]], 'Merge pull request #7 from feat/lnk-03-page: feat(lnk-03): LNK-03 page');
  merge('linkF', [[`${APP}f.ts`, `${ACC}del-01.spec.ts`]]);
  merge('linkPicture', [['pepla-web/public/logo.png', `${ACC}pic-01.spec.ts`]]);
  merge('linkFull', [[...FULL_FILES, `${ACC}spc-02.spec.ts`]]);
  merge('linkIgnored', [[...IGNORED, `${ACC}spc-03.spec.ts`]]);

  for (const [key, files] of Object.entries(CHANGES)) merge(key, [files]);
  // two files go: a support file nothing reads, and a spec (with the only dev test its app file was linked to)
  for (const [key, file] of [['goneSupport', `${S}gone/notes.txt`], ['goneSpec', `${ACC}del-01.spec.ts`]] as const) {
    git('rm', '-q', file);
    git('commit', '-q', '-m', `remove ${key}`);
    sha[key] = git('rev-parse', 'HEAD');
  }
  merge('linkedToGoneSpec', [[`${APP}f.ts`]]);

  // the merges the earlier runs are about: m1 (oldest) to m6 (the one being tested)
  for (const k of [1, 2, 3]) merge(`m${k}`, [[`${ACC}mrg-0${k}.spec.ts`]]);
  git('checkout', '-q', '-b', 'side');
  touch(`${ACC}oth-01.spec.ts`);
  git('commit', '-q', '-a', '-m', 'never merged');
  sha['side'] = git('rev-parse', 'HEAD');
  git('checkout', '-q', 'develop');
  for (const k of [4, 5]) merge(`m${k}`, [[`${ACC}mrg-0${k}.spec.ts`]]);
  merge('m6', [[`${APP}m6.ts`], [`${ACC}mrg-06.spec.ts`]]);
  made = { dir, sha };
  return made;
}
export function removeSample(): void {
  if (made) rmSync(made.dir, { recursive: true, force: true });
  made = undefined;
  lines.clear();
}
/** The commit before `key` on develop, for a range that holds that one merge only. */
export function only(key: string): string {
  const { sha } = sample();
  if (!sha[key]) throw new Error(`no sample change named ${key}`);
  return `${execFileSync('git', ['rev-parse', `${sha[key]}^1`], { cwd: sample().dir, encoding: 'utf8' }).trim()}..${sha[key]}`;
}

/** A copy of the sample at the commit being tested, with this repository's real scripts and workflows over it. */
function workspace(tmp: string): string {
  const { dir } = sample();
  const ws = join(tmp, 'repo');
  cpSync(dir, ws, { recursive: true });
  for (const d of ['scripts/ci', '.github/workflows']) {
    rmSync(join(ws, d), { recursive: true, force: true });
    cpSync(join(REPO, d), join(ws, d), { recursive: true });
  }
  symlinkSync(join(REPO, 'pepla-web', 'node_modules'), join(ws, 'pepla-web', 'node_modules'));
  return ws;
}

// ------------------------------------------------------------------ triggers

const DISPATCH = 'App tests on dev';
export const NIGHTLY = 'App tests on dev (nightly, both widths)';
export const DEPLOYS = 'Deploy Lambdas';
export const TRIGGERS = {
  merge: { event: 'push', workflow: DEPLOYS, inputs: { full: true, on_web_address: true } },
  mergeAlone: { event: 'push', workflow: DISPATCH, inputs: {} },
  nightly: { event: 'schedule', workflow: NIGHTLY, inputs: { full: true, on_web_address: true } },
  nightlyByHand: { event: 'workflow_dispatch', workflow: NIGHTLY, inputs: { full: true, on_web_address: true } },
  monday: { event: 'schedule', workflow: DISPATCH, inputs: {} },
  deployByHand: { event: 'workflow_dispatch', workflow: DEPLOYS, inputs: { full: true, on_web_address: true } },
  byHand: { event: 'workflow_dispatch', workflow: DISPATCH, inputs: { short: false, range: '', on_web_address: false } },
} satisfies Record<string, Trigger>;
export const shortByHand = (range = ''): Trigger => ({ event: 'workflow_dispatch', workflow: DISPATCH, inputs: { short: true, range, on_web_address: true } });
export const rangeOnly = (range: string): Trigger => ({ event: 'workflow_dispatch', workflow: DISPATCH, inputs: { short: false, range, on_web_address: true } });

// ------------------------------------------------------------------ the record of one run

export type Half = { outcome: Outcome; report?: Report | null };
export type Report = { failed?: string[]; passed?: string[]; flaky?: string[]; errors?: string[] };
export const SECRET_WORDS = 'Expected thandi@example.invalid to see Tendai Ncube';

/** Playwright names the file a test is written in, which is a support file for this spec (as nh-348's dev test on develop). */
const WRITTEN_IN: Record<string, string> = { 'sup-01.spec.ts': 'support/sup-01/page.ts' };
/** A Playwright json report, in its real shape. */
export function reportJson(r: Report): string {
  const test = (spec: string, status: 'expected' | 'unexpected' | 'flaky') => ({
    title: spec, file: spec, line: 0, column: 0, specs: [],
    suites: [WRITTEN_IN[spec] ?? spec].map((file) => ({
      title: `${spec.split('.')[0]!.toUpperCase()} sample`, file, line: 3, column: 6,
      specs: [{
        title: 'AC-1 @pepla-dev on dev', ok: status !== 'unexpected', tags: ['pepla-dev'], id: `${file}-1`, file, line: 4, column: 3,
        tests: [{
          timeout: 60000, annotations: [], expectedStatus: 'passed', projectId: 'desktop-1280', projectName: 'desktop-1280', status,
          results: (status === 'flaky' ? ['failed', 'passed'] : [status === 'expected' ? 'passed' : 'failed']).map((s, retry) => ({ workerIndex: 0, parallelIndex: 0, status: s, duration: 900, retry, errors: s === 'failed' ? [{ message: SECRET_WORDS }] : [], ...(s === 'failed' ? { error: { message: SECRET_WORDS } } : {}), stdout: [], stderr: [], startTime: '2026-12-26T12:00:00.000Z', attachments: [] })),
        }],
      }],
    })),
  });
  const name = (id: string): string => `${id}.spec.ts`;
  const [failed, passed, flaky] = [r.failed ?? [], r.passed ?? ['oth-01', 'oth-02'], r.flaky ?? []];
  return JSON.stringify({
    config: { rootDir: '/home/runner/work/hr-portal/hr-portal/pepla-web/e2e/acceptance', version: '1.56.0', workers: 1 },
    suites: [...passed.map((f) => test(name(f), 'expected')), ...failed.map((f) => test(name(f), 'unexpected')), ...flaky.map((f) => test(name(f), 'flaky'))],
    errors: (r.errors ?? []).map((message) => ({ message })),
    stats: { startTime: '2026-12-26T12:00:00.000Z', duration: 1000, expected: passed.length, skipped: 0, unexpected: failed.length, flaky: flaky.length },
  });
}

const OK: Half = { outcome: 'success', report: {} };
export type RecordOf = { sha: string; trigger?: Trigger; first?: Half; second?: Half };
export type Recorded = { line: string; json: any; out: string; code: number | null }; // eslint-disable-line @typescript-eslint/no-explicit-any
const lines = new Map<string, Promise<Recorded>>();

/** Runs the workflow's own record step on two halves and returns the DEV-TESTED line it prints. */
export function record(of: RecordOf): Promise<Recorded> {
  const key = JSON.stringify(of);
  if (!lines.has(key)) lines.set(key, makeRecord(of));
  return lines.get(key)!;
}
async function makeRecord(of: RecordOf): Promise<Recorded> {
  const { steps } = testJob();
  const at = places(steps);
  if (!at.between.some((s) => s.run)) throw new Error('app-e2e-dev.yml has no step between the second half and "Join the two halves\' reports" that records what was tested');
  const tmp = mkdtempSync(join(tmpdir(), 'nh-474-record-'));
  try {
    const ws = workspace(tmp);
    const [first, second] = [of.first ?? OK, of.second ?? OK];
    if (first.report) writeFileSync(join(tmp, 'first-half-results.json'), reportJson(first.report));
    mkdirSync(join(ws, ACC, '.output'), { recursive: true });
    if (second.report) writeFileSync(join(ws, ACC, '.output', 'results.json'), reportJson(second.report));
    const ids = at.halves.map((i) => steps[i]!.id ?? '');
    const ctx = context(tmp, ws, of.trigger ?? TRIGGERS.merge, of.sha, 'http://127.0.0.1:9');
    ctx.steps = { [ids[0]!]: { outcome: first.outcome, outputs: {} }, [ids[1]!]: { outcome: second.outcome, outputs: {} } };
    ctx.status = second.outcome === 'failure' ? 'failure' : 'success';
    let out = '';
    let code: number | null = 0;
    for (const s of at.between) {
      if (!s.run || !runs(s, ctx)) continue;
      const r = await runStep(s, ctx);
      out += r.out;
      code = r.code || code;
    }
    const found = out.split('\n').filter((l) => /^DEV-TESTED \{/.test(l));
    if (found.length !== 1) throw new Error(`the record step prints one line "DEV-TESTED {json}", got ${found.length}:\n${out}`);
    return { line: found[0]!, json: JSON.parse(found[0]!.slice('DEV-TESTED '.length)), out, code };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------------ earlier runs, and GitHub's API

export const DEPLOY_YML = '.github/workflows/deploy-lambdas.yml';
export const NIGHTLY_YML = '.github/workflows/app-e2e-dev-nightly.yml';
export const APP_YML = '.github/workflows/app-e2e-dev.yml';
export type Time = string; // 'HH:MM', on one day
export type FakeJob = { name: string; status?: 'completed' | 'queued' | 'in_progress'; conclusion?: string | null; from?: Time; to?: Time; record?: RecordOf | null };
export type FakeRun = { file: string; sha: string; id?: number; branch?: string; head?: string; event?: string; status?: string; conclusion?: string | null; created?: Time; jobs: FakeJob[] };

const PREFIX: Record<string, string> = { [DEPLOY_YML]: 'E2E on pepla-dev / ', [NIGHTLY_YML]: 'Nightly E2E on pepla-dev / ', [APP_YML]: '' };
const NAME: Record<string, string> = { [DEPLOY_YML]: DEPLOYS, [NIGHTLY_YML]: NIGHTLY, [APP_YML]: DISPATCH };

/** The deploy job, from `from` to `to`. */
export const deploy = (from: Time, to: Time, conclusion = 'success'): FakeJob => ({ name: 'Deploy to pepla-dev', conclusion, from, to });
/** The test job of a run of `file`. */
export const tested = (file: string, from: Time, to: Time, rec: RecordOf | null, conclusion = 'success'): FakeJob => ({ name: `${PREFIX[file] ?? ''}App E2E on pepla-dev`, conclusion, from, to, record: rec });
/** A merge run that deployed the commit and then tested it to the end. */
export const mergeRun = (sha: string, hour: number, more: Partial<FakeRun> = {}, rec: Partial<RecordOf> = {}): FakeRun => {
  const h = String(hour).padStart(2, '0');
  return { file: DEPLOY_YML, sha, event: 'push', created: `${h}:00`, jobs: [deploy(`${h}:05`, `${h}:08`), tested(DEPLOY_YML, `${h}:10`, `${h}:55`, { sha, ...rec })], ...more };
};
/** A merge run a newer merge replaced while it waited: it never deployed and never tested. */
export const droppedRun = (sha: string, hour: number): FakeRun => ({ file: DEPLOY_YML, sha, event: 'push', status: 'completed', conclusion: 'cancelled', created: `${String(hour).padStart(2, '0')}:00`, jobs: [] });

const at = (t: Time | undefined): string | null => (t ? `2026-12-26T${t}:00Z` : null);
const CURRENT = 9000;

export type Api = { url: string; unknown: string[]; close: () => Promise<void> };
/** GitHub's Actions API for these runs. Job logs answer with a redirect to a store that refuses a request carrying the token, as GitHub's does. */
async function api(list: FakeRun[], broken: boolean): Promise<Api> {
  const { steps } = testJob();
  const recordStep = places(steps).between.map((s) => s.run ?? '').join('\n');
  const logs = new Map<number, string>();
  const allRuns = await Promise.all(list.map(async (r, i) => {
    const id = r.id ?? 5000 + i;
    const jobs = await Promise.all(r.jobs.map(async (j, k) => {
      const jobId = id * 10 + k;
      const status = j.status ?? 'completed';
      if (status === 'completed') {
        const line = j.record ? (await record(j.record)).line : 'nothing recorded';
        const stamp = (n: number) => `2026-12-26T${j.to ?? '00:00'}:${String(n % 60).padStart(2, '0')}.1234567Z `;
        // a log repeats the step's own script before what it prints
        const text = ['##[group]Run npm run e2e:acceptance', '  12 passed (20.3m)', '##[endgroup]', ...`##[group]Run ${recordStep}`.split('\n'), ...recordStep.split('\n').map((l) => `\u001b[36;1m${l}\u001b[0m`), 'shell: /usr/bin/bash -e {0}', '##[endgroup]', line, 'Post job cleanup.'];
        logs.set(jobId, `\ufeff${text.map((l, n) => stamp(n) + l).join('\r\n')}\r\n`);
      }
      return { id: jobId, run_id: id, run_attempt: 1, workflow_name: NAME[r.file] ?? 'Other', head_branch: r.branch ?? 'develop', head_sha: r.sha, name: j.name, status, conclusion: status === 'completed' ? (j.conclusion ?? 'success') : null, created_at: at(r.created), started_at: at(j.from ?? r.created), completed_at: status === 'completed' ? at(j.to) : null, steps: [] };
    }));
    return {
      run: { id, name: NAME[r.file] ?? 'Other', path: r.file, head_branch: r.branch ?? 'develop', head_sha: r.sha, event: r.event ?? 'push', status: r.status ?? 'completed', conclusion: r.status && r.status !== 'completed' ? null : (r.conclusion ?? 'success'), run_attempt: 1, run_number: i + 1, workflow_id: [DEPLOY_YML, NIGHTLY_YML, APP_YML].indexOf(r.file) + 101, created_at: at(r.created), run_started_at: at(r.created), updated_at: at(r.jobs.at(-1)?.to ?? r.created), repository: { full_name: REPO_NAME }, head_repository: { full_name: r.head ?? REPO_NAME, fork: r.head !== undefined } },
      jobs,
    };
  }));
  // GitHub lists the newest first, by when the run was made
  allRuns.sort((a, b) => String(b.run.created_at).localeCompare(String(a.run.created_at)));
  const unknown: string[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const send = (code: number, body: unknown, headers: Record<string, string> = {}): void => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', ...headers }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
    const store = /^\/log-store\/(\d+)$/.exec(url.pathname);
    if (store) return req.headers.authorization ? send(401, 'InvalidAuthenticationInfo') : send(200, logs.get(Number(store[1])) ?? '', { 'content-type': 'text/plain' });
    if (broken) return send(500, { message: 'Server Error' });
    if (!/^(bearer|token) /i.test(req.headers.authorization ?? '') || !(req.headers.authorization ?? '').endsWith(TOKEN)) return send(401, { message: 'Requires authentication' });
    const path = url.pathname.replace(`/repos/${REPO_NAME}`, '');
    const q = url.searchParams;
    const page = <T>(all: T[], key: string): void => {
      const per = Math.min(Number(q.get('per_page') ?? 30) || 30, 100);
      const p = Number(q.get('page') ?? 1) || 1;
      send(200, { total_count: all.length, [key]: all.slice((p - 1) * per, p * per) });
    };
    let m = /^\/actions\/(?:workflows\/([^/]+)\/)?runs$/.exec(path);
    if (m) {
      const file = m[1] ? decodeURIComponent(m[1]) : '';
      return page(allRuns.map((r) => r.run).filter((r) => (!file || r.path.endsWith(`/${file}`) || String(r.workflow_id) === file)
        && (!q.get('branch') || r.head_branch === q.get('branch')) && (!q.get('event') || r.event === q.get('event')) && (!q.get('head_sha') || r.head_sha === q.get('head_sha'))
        && (!q.get('status') || r.status === q.get('status') || r.conclusion === q.get('status'))), 'workflow_runs');
    }
    m = /^\/actions\/runs\/(\d+)(\/attempts\/1)?(\/jobs)?$/.exec(path);
    const found = m && allRuns.find((r) => r.run.id === Number(m![1]));
    if (m && found) return m[3] ? page(found.jobs, 'jobs') : send(200, found.run);
    m = /^\/actions\/jobs\/(\d+)(\/logs)?$/.exec(path);
    const job = m && allRuns.flatMap((r) => r.jobs).find((j) => j.id === Number(m![1]));
    if (m && job) return !m[2] ? send(200, job) : logs.has(job.id) ? send(302, '', { location: `http://127.0.0.1:${(server.address() as AddressInfo).port}/log-store/${job.id}` }) : send(404, { message: 'Not Found' });
    unknown.push(`${req.method} ${req.url}`);
    send(404, { message: 'Not Found' });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, unknown, close: () => new Promise((done) => { server.closeAllConnections(); server.close(() => done()); }) };
}

// ------------------------------------------------------------------ choosing

function context(tmp: string, ws: string, trigger: Trigger, sha: string, url: string): Ctx {
  const { m5 } = sample().sha;
  return { trigger, sha, before: m5!, runId: CURRENT, attempt: 1, tmp, workspace: ws, api: url, env: {}, steps: {}, status: 'success' };
}
export type HalfCall = { argv: string[]; filters: string[]; shard: string; projects: string[]; invert: string };
export type Chosen = {
  code: number | null;
  /** The spec files both halves were given; [] means no filter, so everything runs. */
  files: string[];
  halves: HalfCall[];
  summary: string;
  /** The labelled lines of the summary (cards/nh-474.md, "The run summary"). */
  said: { choice: string; would: string; range: string; run: string[] | null; runCount: number; leftOut: string[] | null };
  env: Record<string, string>;
  outputs: Record<string, string>;
  out: string;
  unknown: string[];
  comment: (files: string[]) => Promise<string>;
};
export type Ask = { trigger?: Trigger; switchTo?: 'true' | 'false'; runs?: FakeRun[]; broken?: boolean; attempt?: number; sha?: string };

const STUB = `#!/usr/bin/env node
const fs = require('fs');
fs.appendFileSync(process.env.NH474_CALLS, JSON.stringify(process.argv.slice(2)) + '\\n');
`;
function readCall(argv: string[]): HalfCall {
  const rest = argv.slice(argv.indexOf('--') + 1);
  const out: HalfCall = { argv, filters: [], shard: '', projects: [], invert: '' };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === '--grep-invert') out.invert = rest[++i] ?? '';
    else if (a.startsWith('--shard=')) out.shard = a.slice(8);
    else if (a.startsWith('--project=')) out.projects.push(a.slice(10));
    else if (!a.startsWith('--')) out.filters.push(a);
  }
  return out;
}
const names = (text: string): string[] => [...text.matchAll(/([\w.-]+?)\.spec\.ts/g)].map((m) => m[1]!).sort();
function said(summary: string): Chosen['said'] {
  const all = summary.split('\n').map((l) => l.replace(/[*_`]/g, '').replace(/^[\s\-•]+/, '').trim());
  const line = (re: RegExp): string => all.find((l) => re.test(l))?.replace(re, '').trim() ?? '';
  const list = (re: RegExp): { names: string[]; count: number } | null => {
    const l = all.find((x) => re.test(x));
    return l === undefined ? null : { names: names(l), count: Number(re.exec(l)![1]) };
  };
  const run = list(/^(?:Would run|Run) \((\d+)\):/i);
  return { choice: line(/^Choice:/i), would: line(/^Would choose:/i), range: line(/^Range:/i), run: run?.names ?? null, runCount: run?.count ?? -1, leftOut: list(/^(?:Would leave out|Left out) \((\d+)\):/i)?.names ?? null };
}

/** Runs the choosing step for one trigger, then both halves, and says what each half was given. */
export async function choose(ask: Ask = {}): Promise<Chosen> {
  const { sha } = sample();
  const { steps } = testJob();
  const where = places(steps);
  if (where.chooser.length !== 1) throw new Error(`app-e2e-dev.yml: one step before the first half runs scripts/ci/pick-dev-specs.py, found ${where.chooser.length}`);
  if (!existsSync(join(REPO, 'scripts', 'ci', 'pick-dev-specs.py'))) throw new Error('scripts/ci/pick-dev-specs.py is missing');
  const step = steps[where.chooser[0]!]!;
  const tmp = mkdtempSync(join(tmpdir(), 'nh-474-choose-'));
  const gh = await api(ask.runs ?? [], ask.broken ?? false);
  try {
    const ws = workspace(tmp);
    const ctx = context(tmp, ws, ask.trigger ?? TRIGGERS.merge, ask.sha ?? sha['m6']!, gh.url);
    ctx.attempt = ask.attempt ?? 1;
    const switchTo = ask.switchTo ?? 'true';
    if (ctx.sha !== sha['m6']) execFileSync('git', ['update-ref', '--no-deref', 'HEAD', ctx.sha], { cwd: ws });
    const r: Ran = await runStep(step, ctx, { switchTo });
    ctx.env = r.env;
    if (step.id) ctx.steps[step.id] = { outcome: r.code === 0 ? 'success' : 'failure', outputs: r.outputs };
    const bin = join(tmp, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'npm'), STUB, { mode: 0o755 });
    const halves: HalfCall[] = [];
    for (const i of where.halves) {
      const calls = join(tmp, `half-${i}.txt`);
      writeFileSync(calls, '');
      const h = await runStep({ ...steps[i]!, env: { ...steps[i]!.env, NH474_CALLS: calls } }, ctx, { switchTo, path: bin });
      const got = readFileSync(calls, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as string[]);
      if (got.length !== 1) throw new Error(`a half calls npm once, got ${got.length}: ${h.out}`);
      halves.push(readCall(got[0]!));
    }
    const env = { ...r.env };
    return { code: r.code, files: names(halves[0]?.filters.join(' ') ?? ''), halves, summary: r.summary, said: said(r.summary), env, outputs: r.outputs, out: r.out, unknown: gh.unknown, comment: (files) => comment(ctx, files, switchTo) };
  } finally {
    await gh.close();
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Several at a time: each one starts Playwright's own listing, so four together keep the runner's cores busy and no more. */
export async function inTurn<T, R>(items: T[], each: (item: T) => Promise<R>, width = 4): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await each(items[i]!); }
  }));
  return out;
}

// ------------------------------------------------------------------ the split-off steps and the comment

/** What each split-off step hands to Playwright, for the variables a choosing step left behind. */
export async function splitOffCalls(env: Record<string, string>, trigger: Trigger): Promise<string[][]> {
  const tmp = mkdtempSync(join(tmpdir(), 'nh-474-split-'));
  try {
    mkdirSync(join(tmp, 'repo', 'pepla-web'), { recursive: true });
    const bin = join(tmp, 'bin');
    mkdirSync(bin);
    for (const f of ['npx', 'npm']) writeFileSync(join(bin, f), STUB, { mode: 0o755 });
    const ctx = context(tmp, join(tmp, 'repo'), trigger, sample().sha['m6']!, 'http://127.0.0.1:9');
    ctx.env = env;
    const out: string[][] = [];
    for (const s of places(testJob().steps).splitOff) {
      const calls = join(tmp, 'calls.txt');
      writeFileSync(calls, '');
      if (!runs(s, ctx)) { out.push(['did not run']); continue; }
      await runStep({ ...s, env: { ...s.env, NH474_CALLS: calls } }, ctx, { path: bin });
      out.push([String(s.name), ...readFileSync(calls, 'utf8').split('\n').filter(Boolean)]);
    }
    return out;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const COMMENT = `
const fs = require('fs');
const p = JSON.parse(fs.readFileSync('payload.json', 'utf8'));
const posted = [];
const ok = (data) => Promise.resolve({ data });
const github = { paginate: async () => [], rest: {
  repos: { listPullRequestsAssociatedWithCommit: () => ok([{ number: 7, merged_at: '2026-12-26T10:00:00Z' }]) },
  issues: { listComments: () => ok([]), createComment: (a) => { posted.push(a.body); return ok({ id: 1 }); }, updateComment: (a) => { posted.push(a.body); return ok({ id: 1 }); } } } };
const context = { eventName: p.event, sha: p.sha, runId: 1, runNumber: 1, serverUrl: 'https://github.com', repo: { owner: 'obsydian-tech', repo: 'hr-portal' }, issue: { number: 7 }, payload: { before: p.before } };
const core = new Proxy({}, { get: () => () => {} });
const F = Object.getPrototypeOf(async function () {}).constructor;
new F('require', 'github', 'context', 'core', fs.readFileSync('script.js', 'utf8'))(require, github, context, core).then(() => fs.writeFileSync('posted.json', JSON.stringify(posted)), (e) => { console.error(e); process.exit(1); });
`;
/** The comment the real "post results" step writes after a merge whose main run ran `files`. */
async function comment(ctx: Ctx, files: string[], switchTo: 'true' | 'false'): Promise<string> {
  const step = testJob().steps.find((s) => (s.uses ?? '').startsWith('actions/github-script@') && /createComment/.test(String(s.with?.['script'] ?? '')));
  if (!step) throw new Error('app-e2e-dev.yml has no step that posts the comment');
  const dir = mkdtempSync(join(tmpdir(), 'nh-474-comment-'));
  try {
    mkdirSync(join(dir, ACC, '.output'), { recursive: true });
    writeFileSync(join(dir, ACC, '.output', 'results.json'), reportJson({ passed: files }));
    const { steps } = testJob();
    const full: Ctx = { ...ctx, steps: { ...Object.fromEntries(steps.filter((s) => s.id).map((s) => [s.id!, { outcome: 'success' as Outcome, outputs: {} }])), ...ctx.steps } };
    const base = { ...jobEnv(full, switchTo), ...ctx.env };
    const env = Object.fromEntries(Object.entries(step.env ?? {}).map(([k, v]) => [k, fill(v, { ...full, env: base })]));
    writeFileSync(join(dir, 'script.js'), fill(step.with?.['script'], { ...full, env: base }));
    writeFileSync(join(dir, 'payload.json'), JSON.stringify({ event: ctx.trigger.event, sha: ctx.sha, before: ctx.before }));
    writeFileSync(join(dir, 'run.cjs'), COMMENT);
    const err = await new Promise<string>((done) => {
      const p = spawn(process.execPath, ['run.cjs'], { cwd: dir, env: { PATH: process.env['PATH'] ?? '', ...base, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
      let t = '';
      p.stderr.on('data', (d) => (t += d));
      p.on('close', (code) => done(code === 0 ? '' : t));
    });
    if (err) throw new Error(`the comment script failed: ${err}`);
    const posted = JSON.parse(readFileSync(join(dir, 'posted.json'), 'utf8')) as string[];
    return posted.join('\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
export { readPairs };
