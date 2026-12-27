import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { load as yamlLoad } from 'js-yaml';

/**
 * NH-398 · the dev workflow as AC-8 and AC-11 read it (.github/workflows/app-e2e-dev.yml). Nothing here pins the file's text (standing
 * line 14): the steps are found by what they run, and each step's own --grep / --grep-invert pattern is tested on AC-9's title path.
 */
export const REPO = join(__dirname, '..', '..', '..', '..', '..');
export const WORKFLOW = join(REPO, '.github', 'workflows', 'app-e2e-dev.yml');

export type Step = { job: string; index: number; name: string; run: string; uses: string; if: string; with: Record<string, unknown>; env: Record<string, unknown>; wd: string };
export function steps(file = WORKFLOW): { steps: Step[]; text: string } {
  const text = readFileSync(file, 'utf8');
  const wf = yamlLoad(text) as { jobs?: Record<string, { steps?: Array<Record<string, any>> }> };
  const out: Step[] = [];
  for (const [job, j] of Object.entries(wf.jobs ?? {})) {
    (j.steps ?? []).forEach((s, index) => out.push({ job, index, name: String(s['name'] ?? ''), run: String(s['run'] ?? ''), uses: String(s['uses'] ?? ''), if: String(s['if'] ?? ''), with: s['with'] ?? {}, env: s['env'] ?? {}, wd: String(s['working-directory'] ?? '') }));
  }
  return { steps: out, text };
}

/** A step that runs the acceptance tests, with its own patterns. `grep` null: the step runs every @pepla-dev test its invert leaves in. */
export type Runner = Step & { grep: RegExp | null; invert: RegExp | null; bIsC: boolean };
export function runners(all: Step[]): Runner[] {
  return all.filter((s) => /playwright test|e2e:acceptance/.test(s.run)).map((s) => {
    const g = /--grep\s+"([^"]+)"/.exec(s.run)?.[1];
    const v = /--grep-invert\s+"([^"]+)"/.exec(s.run)?.[1];
    return { ...s, grep: g ? new RegExp(g) : null, invert: v ? new RegExp(v) : null, bIsC: /E2E_(HR_B|B_HR)_EMAIL="?\$\{?E2E_HR_C_EMAIL/.test(s.run) };
  });
}

/** Does this step run a test with this full title path ("project file describe title", as Playwright matches --grep)? */
export const runsTitle = (r: Runner, full: string): boolean => (r.grep ? r.grep.test(full) : true) && !(r.invert && r.invert.test(full));

/** The upload steps of the dev workflow, and where the pictures folder sits from the repo root. */
export const uploads = (all: Step[]): Step[] => all.filter((s) => /actions\/upload-artifact@/.test(s.uses));
export const fromRepo = (abs: string): string => relative(REPO, abs).split('\\').join('/');
