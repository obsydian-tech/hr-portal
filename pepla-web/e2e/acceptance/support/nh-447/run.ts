import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from '../infra-harness';

/**
 * NH-447: runs the real scripts/ci/load-e2e-logins.py once in a fresh python process against this card's own fake boto3
 * (./loader-run.py: made-up mixed-case "+" addresses), and hands back what it printed, what it wrote to $GITHUB_ENV, and the
 * order the two happened in. No AWS, no browser, no AI. Spec: onboarding-cards/specs/NH-447.md. Card notes: ../../cards/nh-447.md.
 */

export const LOADER = join(REPO, 'scripts', 'ci', 'load-e2e-logins.py');
export const DEV_ACCOUNT = '424556617428';

export type Event =
  | { k: 'out' | 'err'; t: string; env: string }
  | { k: 'env'; t: string }
  | { k: 'end'; env: string };

export type LoaderRun = {
  code: number;
  /** Everything the process printed, from the real pipes (so a print that skips sys.stdout is still here). */
  stdout: string;
  stderr: string;
  /** The $GITHUB_ENV file after the run, and its NAME=value lines. */
  envText: string;
  env: Record<string, string>;
  requested: string[];
  events: Event[];
};

let counter = 0;

export function runLoader(account = DEV_ACCOUNT, loader = LOADER): LoaderRun {
  const dir = mkdtempSync(join(tmpdir(), `nh-447-loader-${process.pid}-${++counter}-`));
  const envFile = join(dir, 'github-env.txt');
  writeFileSync(envFile, '');
  const r = spawnSync('python3', ['-I', join(__dirname, 'loader-run.py'), loader, join(dir, 'out.json')], {
    cwd: REPO, encoding: 'utf8', timeout: 60_000, env: { PATH: process.env['PATH'] ?? '', GITHUB_ENV: envFile, FAKE_ACCOUNT: account },
  });
  const out = existsSync(join(dir, 'out.json')) ? JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8')) : { code: 1, requested: [], events: [] };
  const envText = readFileSync(envFile, 'utf8');
  const env = Object.fromEntries(envText.split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  return {
    code: r.status === 0 ? Number(out.code) : (r.status ?? 1),
    stdout: r.stdout ?? '', stderr: r.stderr ?? '', envText, env, requested: out.requested ?? [], events: out.events ?? [],
  };
}

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The index of the first event at which the login's lines are in $GITHUB_ENV: a recorded write that holds its NAME= / NAME<<
 * line or one of its values, or a print whose "file as it was just before" already holds them. -1 if never.
 */
export function writtenAt(events: Event[], prefix: string, values: string[]): number {
  const name = new RegExp(`(^|\\n)${esc(prefix)}_(EMAIL|PASSWORD)(=|<<)`);
  const holds = (text: string): boolean => name.test(text) || values.some((v) => v !== '' && text.includes(v));
  let recorded = '';
  for (let i = 0; i < events.length; i++) {
    const e = events[i]!;
    if (e.k === 'env') { recorded += e.t; if (holds(recorded)) return i; }
    else if (holds(recorded) || holds(e.env)) return i;
  }
  return -1;
}

/** The index of the print event that completes the whole line `::add-mask::<value>` on stdout. -1 if never. */
export function maskedAt(events: Event[], value: string): number {
  const line = `::add-mask::${value}`;
  let out = '';
  for (let i = 0; i < events.length; i++) {
    const e = events[i]!;
    if (e.k !== 'out') continue;
    out += e.t;
    if (out.split('\n').slice(0, -1).includes(line)) return i;
  }
  return -1;
}
