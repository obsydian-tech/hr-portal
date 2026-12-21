import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Child lock rec-08.5 (NH-321 step A, 20 Dec 2026). NH-321 changes the REC-08 removal job in two ways that move rec-08.spec.ts lines:
 *
 * 1. D-321.16: before any row goes, the job empties the candidate's own folder `recruitment/<company>/candidates/<id>/` (and again after
 *    the candidate row), and each daily run first lists the folders of candidates tombstoned in the last 2 days. So a version list or a
 *    delete may now also be under the exact folder of a candidate the job removes, never anywhere else.
 * 2. D-321.21 (the BA's recommendation, Q-321.8 to Iggie): a company with Recruitment off still has its due candidates removed, with every
 *    other check unchanged, and logs "Module off, removals only" instead of "Module off, skipped".
 *
 * Both apply only once NH-321 step A is in the tree (lambda/candidateCv/index.mjs exists); before that, every moved line expects exactly
 * what it expected before. nh-321.spec.ts AC-A10 judges the new behaviour itself. If Iggie says no to D-321.21, the module-off half of this
 * file is taken out again by a child lock.
 */
export const nh321Landed = (repo: string): boolean => existsSync(join(repo, 'lambda', 'candidateCv', 'index.mjs'));

/** The exact folder NH-321 sweeps for one candidate. */
export const nh321FolderOf = (tenant: string, candidateId: string): string => `recruitment/${tenant}/candidates/${candidateId}/`;

/** The log line of a company with Recruitment off: before NH-321 and after it (D-321.21). */
export const moduleOffLine = (repo: string): string => (nh321Landed(repo) ? 'Module off, removals only' : 'Module off, skipped');

type Call = { service: string; op?: string; [k: string]: any };

/**
 * The calls of one company's pass of the daily job, in order: from the pass's first call that names the company's own key
 * (`"TENANT#<id>"` or `TENANT#<id>#REMOVED"`) up to the first call of another company's pass that comes after it.
 */
export function passOf(calls: Call[], tenant: string, tenants: string[]): Call[] {
  const startOf = (t: string): number => calls.findIndex((c) => { const s = JSON.stringify(c.input ?? c); return s.includes(`TENANT#${t}\\"`) || s.includes(`TENANT#${t}"`) || s.includes(`TENANT#${t}#REMOVED`); });
  const from = startOf(tenant);
  if (from < 0) return [];
  const others = tenants.filter((t) => t !== tenant).map(startOf).filter((i) => i > from);
  const to = others.length ? Math.min(...others) : calls.length;
  return calls.slice(from, to);
}
