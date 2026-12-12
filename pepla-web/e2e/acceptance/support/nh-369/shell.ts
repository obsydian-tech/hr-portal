import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, stripComments } from '../infra-harness';
/**
 * NH-369: older locks that froze HR's sidebar (mod-02 AC-5 and AC-9, child lock mod-02.14) set aside exactly what this card adds:
 * the heading "Records" and the one item People at /hr/people (no count, not the open page). Anything else new, moved or renamed
 * still counts against them. The item's icon is not judged here; nh-369.spec.ts AC-10 judges the registry entry (icon users).
 */
type Item = { label: string; href: string; icon: string; count: string | null; current: string | null };
type Snap = { headings: string[]; items: Item[] };

const isPeople = (i: Item) => i.label === 'People' && i.href === '/hr/people' && i.count === null && i.current === null && i.icon !== '';

/** The snapshot without NH-369's heading and item, only when it holds exactly one of each; otherwise the snapshot as it is. */
export function withoutNh369<T extends Snap>(got: T): T {
  if (got.items.filter(isPeople).length !== 1 || got.headings.filter((h) => h === 'Records').length !== 1) return got;
  return { ...got, headings: got.headings.filter((h) => h !== 'Records'), items: got.items.filter((i) => !isPeople(i)) };
}
/** How many sidebar items NH-369 adds to this snapshot (0 or 1), for the geometry count. */
export const nh369Extra = (got: Snap): number => (withoutNh369(got) === got ? 0 : 1);

/** True once core/nav.ts holds NH-369's entry exactly as D-369.14 gives it (the build is in). */
export function nh369InNav(): boolean {
  const nav = stripComments(readFileSync(join(REPO, 'pepla-web', 'src', 'app', 'core', 'nav.ts'), 'utf8'));
  const entries = [...nav.matchAll(/\{\s*id\s*:\s*'([^']+)'[^{}]*\}/g)].map((m) => m[0].replace(/\s+/g, ' '));
  return entries.filter((e) => /^\{ id: 'hr-people', group: 'Records', label: 'People', icon: 'users', route: '\/hr\/people', roles: \[ROLE\.hrStaff\],? \}$/.test(e)).length === 1;
}
/** Where HR's Employee Records tile goes: /hr/people once NH-369's entry is in (child lock mod-03.3), else what the older test expects. */
export const hrRecordsPage = (before: string): string => (nh369InNav() ? '/hr/people' : before);
