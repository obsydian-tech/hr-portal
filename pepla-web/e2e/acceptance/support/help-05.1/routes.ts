import { execFileSync } from 'node:child_process';
import { REPO } from '../journey-harness';

/**
 * Child lock help-05.1 (HELP-05 AC-10). AC-10 refused any change to site.routes.ts, so every public site card
 * that adds its page (SITE-12 /product/leave, SITE-13 /trust) failed it. This judges the file line by line
 * instead: a pull request may ADD a page line, and nothing else. A removed line, a changed line (a removed line
 * plus an added one) and any other added line are refused.
 */
export const SITE_ROUTES = 'pepla-web/src/app/site.routes.ts';

/**
 * A public page line, the whole line and nothing after it (lock check round 1):
 * `{ path: '<name>', loadComponent: () => import('./...').then((m) => m.<Page>), canActivate: [siteStyles], title: '...' },`
 * Not '', not '**'.
 */
export const PAGE_LINE = /^\{ path: '[A-Za-z0-9][A-Za-z0-9/-]*', loadComponent: \(\) => import\('\.\/[A-Za-z0-9_./-]+'\)\.then\(\(m\) => m\.[A-Za-z0-9_]+\), canActivate: \[siteStyles\], title: '[^']*' \},$/;

export interface LineChanges {
  added: string[];
  removed: string[];
}

/**
 * Lines of `path` that the pull request being checked adds and removes, or null when this run is not
 * checking a pull request. The same comparison as prChanges in support/journey-harness.ts: in GitHub Actions
 * HEAD^1..HEAD (GitHub's merge of the PR into its base); locally the working tree against the merge base
 * with origin/develop.
 */
export function prLineChanges(path: string): LineChanges | null {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: REPO, encoding: 'utf8' });
  let diff: string;
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    if (process.env['GITHUB_EVENT_NAME'] !== 'pull_request') return null;
    const sha = process.env['GITHUB_SHA'] ?? git('rev-parse', 'HEAD').trim();
    try {
      git('rev-parse', '--verify', '-q', 'HEAD^1');
    } catch {
      git('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', sha);
    }
    diff = git('diff', '-U0', '--no-color', '--no-ext-diff', '--no-renames', 'HEAD^1', 'HEAD', '--', path);
  } else {
    const base = git('merge-base', 'origin/develop', 'HEAD').trim();
    diff = git('diff', '-U0', '--no-color', '--no-ext-diff', '--no-renames', base, '--', path);
  }
  return parseLineChanges(diff);
}

/** The + and - lines of a unified diff, after its first hunk header (so "--- a/" and "+++ b/" are skipped). */
export function parseLineChanges(diff: string): LineChanges {
  const added: string[] = [];
  const removed: string[] = [];
  let inHunk = false;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) inHunk = false;
    else if (line.startsWith('@@')) inHunk = true;
    else if (!inHunk) continue;
    else if (line.startsWith('+')) added.push(line.slice(1));
    else if (line.startsWith('-')) removed.push(line.slice(1));
  }
  return { added, removed };
}

/** What AC-10 refuses in site.routes.ts: every removed line, and every added line that is not a page line. */
export function refusedRouteLines(changes: LineChanges | null): string[] {
  if (changes === null) return [];
  return [
    ...changes.removed.map((l) => `removed: ${l.trim()}`),
    ...changes.added.filter((l) => !PAGE_LINE.test(l.trim())).map((l) => `added: ${l.trim()}`),
  ];
}
