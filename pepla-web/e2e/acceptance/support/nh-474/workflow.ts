import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { load as yamlLoad } from 'js-yaml';

/**
 * NH-474 · the dev workflow as these tests run it (.github/workflows/app-e2e-dev.yml).
 *
 * Nothing here pins the file's text (standing line 14). A step is found by what it runs or by where it sits, its `${{ }}` parts are
 * worked out for a trigger the way GitHub does it, and its own script is then run by bash in a small copy of a repository (world.ts).
 */
export const REPO = resolve(__dirname, '..', '..', '..', '..', '..');
export const APP_TESTS = '.github/workflows/app-e2e-dev.yml';
export const CHOOSER = 'pick-dev-specs.py';
export const SWITCH = 'DEV_SHORT_RUN';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Step = { id?: string; name?: string; if?: unknown; run?: string; uses?: string; env?: Record<string, unknown>; with?: Record<string, unknown>; 'working-directory'?: string; 'continue-on-error'?: unknown };
export type Job = { name?: string; env?: Record<string, unknown>; permissions?: Record<string, string>; steps?: Step[] };
export type Workflow = { on: any; env?: Record<string, unknown>; permissions?: any; jobs: Record<string, Job> };

export const readWorkflow = (): Workflow => yamlLoad(readFileSync(join(REPO, APP_TESTS), 'utf8')) as Workflow;

/** The job that runs the new app's acceptance tests, and its steps. */
export function testJob(wf: Workflow = readWorkflow()): { wf: Workflow; job: Job; steps: Step[] } {
  const job = Object.values(wf.jobs).find((j) => (j.steps ?? []).some((s) => /npm run e2e:acceptance/.test(s.run ?? '')));
  if (!job) throw new Error(`${APP_TESTS}: no job runs the new app acceptance tests`);
  return { wf, job, steps: job.steps ?? [] };
}

/** Where the parts of the main run sit in the job. */
export function places(steps: Step[]): { chooser: number[]; halves: number[]; join: number; between: Step[]; splitOff: Step[] } {
  const halves = steps.flatMap((s, i) => (/npm run e2e:acceptance/.test(s.run ?? '') ? [i] : []));
  const chooser = steps.flatMap((s, i) => ((s.run ?? '').includes(CHOOSER) && i < (halves[0] ?? 0) ? [i] : []));
  const joinAt = steps.findIndex((s) => /merge-playwright-json\.py/.test(s.run ?? ''));
  const last = halves[halves.length - 1] ?? 0;
  return {
    chooser,
    halves,
    join: joinAt,
    between: joinAt > last ? steps.slice(last + 1, joinAt) : [],
    splitOff: steps.filter((s) => /playwright test (-c|--config) e2e\/acceptance\/playwright\.config\.ts/.test(s.run ?? '') && !(s.run ?? '').includes(CHOOSER)),
  };
}

// ------------------------------------------------------------------ GitHub's ${{ }} expressions

export type Trigger = {
  event: 'push' | 'schedule' | 'workflow_dispatch';
  /** The caller's workflow name (github.workflow). */
  workflow: string;
  /** `inputs`: what the caller passes, or what was typed on the by-hand form. */
  inputs: Record<string, string | boolean>;
};
export type Outcome = 'success' | 'failure' | 'cancelled' | 'skipped' | '';
export type Ctx = {
  trigger: Trigger;
  sha: string;
  before: string;
  runId: number;
  attempt: number;
  tmp: string;
  workspace: string;
  api: string;
  env: Record<string, string>;
  steps: Record<string, { outcome: Outcome; outputs: Record<string, string> }>;
  /** What always(), failure() and cancelled() answer. */
  status: 'success' | 'failure' | 'cancelled';
};
export const REPO_NAME = 'obsydian-tech/hr-portal';
export const TOKEN = 'token-of-this-run';

/** One expression, worked out. An unknown name is empty, as on GitHub. */
export function evaluate(expr: string, ctx: Ctx): unknown {
  const event: any = ctx.trigger.event === 'push' ? { before: ctx.before, after: ctx.sha, ref: 'refs/heads/develop' } : { inputs: ctx.trigger.inputs };
  const values: Record<string, any> = {
    github: {
      event_name: ctx.trigger.event, sha: ctx.sha, ref: 'refs/heads/develop', ref_name: 'develop', repository: REPO_NAME, repository_owner: 'obsydian-tech',
      run_id: String(ctx.runId), run_attempt: String(ctx.attempt), workflow: ctx.trigger.workflow, token: TOKEN, api_url: ctx.api, server_url: 'https://github.com',
      workspace: ctx.workspace, event,
    },
    inputs: ctx.trigger.inputs, env: ctx.env, runner: { temp: ctx.tmp, os: 'Linux' }, steps: ctx.steps, needs: { gate: { outputs: { run: 'true' }, result: 'success' } },
    job: { status: ctx.status }, vars: {}, secrets: { GITHUB_TOKEN: TOKEN },
  };
  const fns = {
    always: () => true, cancelled: () => ctx.status === 'cancelled', failure: () => ctx.status === 'failure', success: () => ctx.status === 'success',
    contains: (a: any, b: any) => (Array.isArray(a) ? a.map(String).includes(String(b)) : String(a ?? '').toLowerCase().includes(String(b ?? '').toLowerCase())),
    startsWith: (a: any, b: any) => String(a ?? '').toLowerCase().startsWith(String(b ?? '').toLowerCase()),
    endsWith: (a: any, b: any) => String(a ?? '').toLowerCase().endsWith(String(b ?? '').toLowerCase()),
    format: (f: any, ...a: any[]) => String(f).replace(/\{(\d+)\}/g, (_m, i) => String(a[Number(i)] ?? '')),
    toJSON: (v: any) => JSON.stringify(v ?? null, null, 2), fromJSON: (v: any) => JSON.parse(String(v)),
  };
  // names keep their dashes on GitHub (steps.due-dates.outcome), and a missing step along the way is empty, not an error
  const js = expr.replace(/'(?:[^']|'')*'|([A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)+)/g, (m, name?: string) => {
    if (!name) return JSON.stringify(m.slice(1, -1).replace(/''/g, "'"));
    return `$get(${JSON.stringify(name.split('.'))})`;
  });
  const get = (path: string[]) => path.reduce<any>((v, k) => (v == null ? undefined : v[k]), values);
  // an empty value and '' are equal on GitHub, and a boolean input equals 'true' when it reaches a script
  const run = new Function('$get', ...Object.keys(fns), `return (${js});`);
  return run((p: string[]) => get(p) ?? '', ...Object.values(fns));
}
export const fill = (text: unknown, ctx: Ctx): string => String(text ?? '').replace(/\$\{\{([\s\S]*?)\}\}/g, (_m, e: string) => String(evaluate(e, ctx) ?? ''));

/** Does the step run? A condition that names no status check also needs everything before it to have passed, as on GitHub. */
export function runs(step: Step, ctx: Ctx): boolean {
  const raw = String(step.if ?? '').trim();
  const expr = /^\$\{\{([\s\S]*)\}\}$/.exec(raw)?.[1] ?? raw;
  const asks = /\b(always|cancelled|failure|success)\s*\(/.test(expr);
  if (!asks && ctx.status !== 'success') return false;
  return expr.trim() === '' ? true : Boolean(evaluate(expr, ctx));
}

/** The variables the job gives every step: the workflow's, then the job's (the switch as the test sets it). */
export function jobEnv(ctx: Ctx, switchTo?: 'true' | 'false'): Record<string, string> {
  const { wf, job } = testJob();
  const out: Record<string, string> = {};
  for (const block of [wf.env, job.env]) for (const [k, v] of Object.entries(block ?? {})) out[k] = k === SWITCH && switchTo ? switchTo : fill(v, { ...ctx, env: { ...ctx.env, ...out } });
  return out;
}

/** Where the switch is written, as plain values. */
export function switchValues(): string[] {
  const { wf, job, steps } = testJob();
  return [wf.env, job.env, ...steps.map((s) => s.env)].flatMap((e) => (e && SWITCH in e ? [String(e[SWITCH])] : []));
}

// ------------------------------------------------------------------ running a step

/** GITHUB_ENV and GITHUB_OUTPUT files: NAME=value lines and NAME<<END blocks. */
export function readPairs(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(file)) return out;
  const lines = readFileSync(file, 'utf8').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const block = /^([\w-]+)<<(.+)$/.exec(lines[i]!);
    if (block) {
      const body: string[] = [];
      for (i++; i < lines.length && lines[i] !== block[2]; i++) body.push(lines[i]!);
      out[block[1]!] = body.join('\n');
      continue;
    }
    const at = lines[i]!.indexOf('=');
    if (at > 0) out[lines[i]!.slice(0, at)] = lines[i]!.slice(at + 1);
  }
  return out;
}

export type Ran = { code: number | null; out: string; env: Record<string, string>; outputs: Record<string, string>; summary: string };

/** Runs one step's own script with bash, the way the runner does, in `ctx.workspace`. Only the values named here reach it. */
export async function runStep(step: Step, ctx: Ctx, opts: { switchTo?: 'true' | 'false'; path?: string } = {}): Promise<Ran> {
  const files = { GITHUB_ENV: join(ctx.tmp, 'env.txt'), GITHUB_OUTPUT: join(ctx.tmp, 'output.txt'), GITHUB_STEP_SUMMARY: join(ctx.tmp, 'summary.md'), GITHUB_EVENT_PATH: join(ctx.tmp, 'event.json') };
  for (const f of [files.GITHUB_ENV, files.GITHUB_OUTPUT, files.GITHUB_STEP_SUMMARY]) writeFileSync(f, '');
  writeFileSync(files.GITHUB_EVENT_PATH, JSON.stringify(ctx.trigger.event === 'push' ? { before: ctx.before, after: ctx.sha } : { inputs: ctx.trigger.inputs }));
  const base = { ...jobEnv(ctx, opts.switchTo), ...ctx.env };
  const own: Record<string, string> = {};
  for (const [k, v] of Object.entries(step.env ?? {})) own[k] = k === SWITCH && opts.switchTo ? opts.switchTo : fill(v, { ...ctx, env: base });
  const script = join(ctx.tmp, 'step.sh');
  writeFileSync(script, fill(step.run, { ...ctx, env: { ...base, ...own } }));
  const env: Record<string, string> = {
    PATH: `${opts.path ? `${opts.path}:` : ''}${process.env['PATH'] ?? ''}`, HOME: ctx.tmp, LANG: 'C.UTF-8', CI: 'true', NO_COLOR: '1', PYTHONDONTWRITEBYTECODE: '1',
    GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: ctx.trigger.event, GITHUB_SHA: ctx.sha, GITHUB_REF: 'refs/heads/develop', GITHUB_REF_NAME: 'develop', GITHUB_REPOSITORY: REPO_NAME,
    GITHUB_RUN_ID: String(ctx.runId), GITHUB_RUN_ATTEMPT: String(ctx.attempt), GITHUB_WORKFLOW: ctx.trigger.workflow, GITHUB_API_URL: ctx.api, GITHUB_SERVER_URL: 'https://github.com',
    GITHUB_WORKSPACE: ctx.workspace, RUNNER_TEMP: ctx.tmp, ...files, ...base, ...own,
  };
  const cwd = join(ctx.workspace, fill(step['working-directory'] ?? '.', ctx));
  return new Promise((done) => {
    const p = spawn('bash', ['--noprofile', '--norc', '-e', script], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => done({ code, out, env: readPairs(files.GITHUB_ENV), outputs: readPairs(files.GITHUB_OUTPUT), summary: readFileSync(files.GITHUB_STEP_SUMMARY, 'utf8') }));
  });
}
