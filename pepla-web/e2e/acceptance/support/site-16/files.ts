import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const PEPLA_WEB = join(__dirname, '..', '..', '..', '..');

/**
 * SITE-16 AC-8, the file rule. The same base rules as SITE-03 to SITE-15: the base is the merge-base of HEAD with origin/develop (else develop); in CI, where the
 * pull request's merge commit is checked out with no develop branch, it is the merge commit's first parent (fetch depth 2 of GITHUB_SHA when needed), never the
 * commit itself. `--no-renames`, so a moved file shows as its two paths.
 */
export function changedFiles(): string[] {
  const git = (...a: string[]) => execFileSync('git', a, { cwd: PEPLA_WEB, encoding: 'utf8' }).trim();
  let base = '';
  for (const ref of ['origin/develop', 'develop']) { try { base = git('merge-base', 'HEAD', ref); break; } catch { /* next */ } }
  if (!base && process.env['GITHUB_ACTIONS'] === 'true') {
    try { git('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { git('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? git('rev-parse', 'HEAD')); }
    try { base = git('rev-parse', 'HEAD^1'); } catch { /* stays empty */ }
    if (base && base === git('rev-parse', 'HEAD')) base = '';
  }
  if (!base) throw new Error('develop is known (git merge-base HEAD origin/develop): no base');
  return git('diff', '--name-only', '--no-renames', base, 'HEAD', '--', '.').split('\n').filter(Boolean).map((f: string) => f.replace(/^pepla-web\//, ''));
}

/** The pull request carries this card's tests (the builder merges the lock commit), so it is SITE-16's. */
export const isThisCard = (f: string): boolean => /^e2e\/acceptance\/(site-16\.spec\.ts|support\/site-16\/|cards\/site-16\.md$)/.test(f);

/**
 * What SITE-16 may change (spec AC-8): the site's own folder, the public pages, this card's tests and notes, and the two files of its child locks
 * (site-02.3 in site-02.spec.ts, site-08.5 in site-08.spec.ts). Whole paths, anchored at both ends.
 */
export const allowed = (f: string): boolean =>
  /^src\/app\/ds\/site\/(?!\.\.)[\w./-]+$/.test(f) ||
  /^src\/app\/features\/public\/[\w./-]+$/.test(f) ||
  /^e2e\/acceptance\/(site-16|site-02|site-08)\.spec\.ts$/.test(f) ||
  /^e2e\/acceptance\/cards\/site-16\.md$/.test(f) ||
  /^e2e\/acceptance\/support\/site-16\/[\w./-]+$/.test(f);

/** Always refused: the route files, the app's config, the design system copy, the generated list and the signed-in code. */
export const refused = (f: string): boolean =>
  /^src\/app\/(site\.routes|app\.routes|app\.routes\.server|app\.config|app\.config\.server)\.ts$/.test(f) ||
  f.startsWith('src/styles/design-system/') || f === 'src/app/ds/all.ts' ||
  (f.startsWith('src/app/features/') && !f.startsWith('src/app/features/public/'));

export const outside = (files: string[]): string[] => files.filter((f) => !allowed(f) || refused(f) || /\.\.|\/\.output\//.test(f));
