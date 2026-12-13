import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, stripComments } from '../infra-harness';
/**
 * NH-372 step B: older locks that froze the employee's sidebar and Records tile set aside exactly what D-372.14 adds: the heading
 * "Records" and the one item My details at /me (no count; marked only on /me), from the one core/nav.ts entry written as D-372.14
 * gives it. Anything else new, moved or renamed still counts against them. Child locks onb-19.4, onb-05.4, nh-369.7, mod-03.4 and
 * mod-02.15 use these; nh-372-page.spec.ts AC-13 judges the item itself.
 */
type Item = { label: string; href: string; icon: string; count: string | null; current: string | null };
type Snap = { headings: string[]; items: Item[] };

/** The entry exactly as D-372.14 gives it, white space folded. */
export const NH372_ENTRY = /^\{ id: 'employee-my-details', group: 'Records', label: 'My details', icon: 'user', route: '\/me', roles: \[ROLE\.employee\],? \}$/;

const entries = (): string[] => {
  const nav = stripComments(readFileSync(join(REPO, 'pepla-web', 'src', 'app', 'core', 'nav.ts'), 'utf8'));
  return [...nav.matchAll(/\{\s*id\s*:\s*'([^']+)'[^{}]*\}/g)].map((m) => m[0].replace(/\s+/g, ' '));
};

/** True once core/nav.ts holds NH-372's entry exactly as D-372.14 gives it, once (the build is in). */
export function nh372InNav(): boolean {
  return entries().filter((e) => NH372_ENTRY.test(e)).length === 1;
}
/** The registry ids that are NH-372's (the one entry, only when exact); for "the employee has exactly these entries" checks. */
export const nh372Ids = (): string[] => (nh372InNav() ? ['employee-my-details'] : []);
/** The employee's sidebar link names: the older list, then My details once NH-372's entry is in. */
export const employeeItems = (before: string[]): string[] => (nh372InNav() ? [...before, 'My details'] : before);
/** Where an employee's Records tile ("My details") goes: /me once NH-372's entry is in (child lock mod-03.4 / nh-369.7), else what the older test expects. */
export const employeeRecordsPage = (before: string): string => (nh372InNav() ? '/me' : before);

const isMine = (i: Item) => i.label === 'My details' && i.href === '/me' && i.count === null && i.current === null && i.icon !== '';

/** The snapshot without NH-372's heading and item, only when it holds exactly one of each and the entry is in; otherwise as it is. */
export function withoutNh372<T extends Snap>(got: T): T {
  if (!nh372InNav() || got.items.filter(isMine).length !== 1 || got.headings.filter((h) => h === 'Records').length !== 1) return got;
  return { ...got, headings: got.headings.filter((h) => h !== 'Records'), items: got.items.filter((i) => !isMine(i)) };
}
/** How many sidebar items NH-372 adds to this snapshot (0 or 1), for the geometry count. */
export const nh372Extra = (got: Snap): number => (withoutNh372(got) === got ? 0 : 1);
