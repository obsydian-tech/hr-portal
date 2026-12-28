import { signal } from '@angular/core';
import type { IconName, NavSection } from '../ds';
import { ROLE } from './roles';

export const GROUPS = ['Today', 'Records', 'Hire', 'Recruitment settings', 'Onboard', 'Leave', 'Comply', 'Help desk', 'Perform', 'Settings'] as const;
export type NavGroup = (typeof GROUPS)[number];
export type Access = { fact?: string; unlessPaused?: boolean; module?: string; roles?: readonly string[]; perms?: readonly string[]; allOf?: readonly string[]; anyOf?: readonly Access[]; noneOf?: readonly Access[] };
export type NavEntry = Access & { id: string; group: NavGroup; label: string; icon: IconName; route: string; order?: number };
export type Who = { roles: readonly string[]; perms: readonly string[]; modules: ReadonlySet<string>; paused?: boolean; facts?: ReadonlySet<string> };

/** Rule 4 and rule 5 in one place: the shell and the route guard ask the same question. */
export function allowed(a: Access, who: Who): boolean {
  if (a.anyOf?.length && !a.anyOf.some((x) => allowed(x, who))) return false;
  if (a.noneOf?.some((x) => allowed(x, who))) return false;
  if (a.unlessPaused && who.paused) return false;
  if (a.module && !who.modules.has(a.module)) return false;
  if (a.fact && !who.facts?.has(a.fact)) return false;
  if (a.allOf?.length && !a.allOf.every((g) => who.roles.includes(g) || who.perms.includes(g))) return false;
  const lists = [a.roles, a.perms].filter((l): l is readonly string[] => !!l?.length);
  if (!lists.length) return true;
  return (a.roles ?? []).some((r) => who.roles.includes(r)) || (a.perms ?? []).some((p) => who.perms.includes(p));
}

/** NH-380: My team is for a manager who is not HR (HR has People). No module. */
export const MY_TEAM_ACCESS: Access = { roles: [ROLE.manager], noneOf: [{ roles: [ROLE.hrStaff] }] };

/** The first page for a person, a table. */
const LANDING: ReadonlyArray<{ role: string; to: string }> = [
  { role: ROLE.hrStaff, to: '/hr' },
  { role: ROLE.admin, to: '/admin/ask-batsi' },
  { role: ROLE.employee, to: '/start' },
];
export function landingFor(roles: readonly string[], _perms: readonly string[], _modules: readonly string[]): string {
  const hit = LANDING.find((l) => roles.includes(l.role))?.to;
  if (hit) return hit;
  // NH-380: a manager-only person lands on Hire when the company has Recruitment, otherwise on My team (the modules call failing reads as none).
  if (roles.includes(ROLE.manager)) return _modules.includes('recruitment') ? '/hire/mine' : '/team';
  return '/sign-in';
}

const registry = signal<NavEntry[]>([
  { id: 'hr-today', group: 'Today', label: 'Today', icon: 'house', route: '/hr', roles: [ROLE.hrStaff] },
  { id: 'hr-documents', group: 'Today', label: 'Documents to check', icon: 'files', route: '/hr/documents', roles: [ROLE.hrStaff] },
  // NH-369: HR's People list. Being first in Records, it is also where HR's Employee Records tile opens.
  { id: 'hr-people', group: 'Records', label: 'People', icon: 'users', route: '/hr/people', roles: [ROLE.hrStaff] },
  { id: 'employee-today', group: 'Today', label: 'Today', icon: 'house', route: '/start', roles: [ROLE.employee] },
  { id: 'employee-onboarding', group: 'Today', label: 'My onboarding', icon: 'list-checks', route: '/start/onboarding', roles: [ROLE.employee] },
  // NH-372: an employee's own record. Being first in Records, it is also where the employee's Records tile (My details) opens.
  { id: 'employee-my-details', group: 'Records', label: 'My details', icon: 'user', route: '/me', roles: [ROLE.employee] },
  // NH-380: a manager's own direct team, after My details and before Change requests, so it is also where a manager's Records tile opens (HR has People).
  { id: 'manager-my-team', group: 'Records', label: 'My team', icon: 'users', route: '/team', ...MY_TEAM_ACCESS },
  // NH-397: Set-up first in Settings; Change requests for an Administrator without HR.
  { id: 'admin-set-up', group: 'Settings', label: 'Set-up', icon: 'list-checks', route: '/admin/set-up', roles: [ROLE.admin], order: -10 },
  { id: 'admin-requests', group: 'Records', label: 'Change requests', icon: 'files', route: '/admin/requests', roles: [ROLE.admin], noneOf: [{ roles: [ROLE.hrStaff] }] },
  // NH-391: the company's own details and their history. No module (every company has them); first in Settings.
  { id: 'admin-company', group: 'Settings', label: 'Company', icon: 'building-2', route: '/admin/company', roles: [ROLE.admin] },
  // NH-392: the company colour (the logo joins it later); second in Settings, no module.
  { id: 'admin-logo-colour', group: 'Settings', label: 'Logo and colour', icon: 'sliders-horizontal', route: '/admin/logo-and-colour', roles: [ROLE.admin] },
  // CHAT-03: no module, so an admin can reach it while Ask Batsi is off.
  { id: 'admin-ask-batsi', group: 'Settings', label: 'Ask Batsi', icon: 'sparkles', route: '/admin/ask-batsi', roles: [ROLE.admin] },
  // NH-326: an Admin gives or takes away the Approve offers tick. Needs the Recruitment module, since the tick only means something there.
  { id: 'admin-users', group: 'Settings', label: 'Users and roles', icon: 'users', route: '/admin/users', roles: [ROLE.admin], unlessPaused: true },
]);
export const navEntries = registry.asReadonly();
export function registerNav(entries: NavEntry[]): void {
  registry.update((r) => [...r, ...entries.filter((e) => !r.some((x) => x.id === e.id))]);
}

export function sectionsFor(entries: readonly NavEntry[], who: Who, count?: (e: NavEntry) => { count: number; countLabel: string } | null): NavSection[] {
  const sections: NavSection[] = [];
  for (const group of GROUPS) {
    const items = entries
      .map((e, i) => ({ e, i }))
      .filter(({ e }) => e.group === group && allowed(e, who))
      .sort((a, b) => (a.e.order ?? 0) - (b.e.order ?? 0) || a.i - b.i)
      .map(({ e }) => ({ label: e.label, icon: e.icon, link: e.route, ...(count?.(e) ?? {}) }));
    if (items.length) sections.push(group === 'Today' ? { items } : { heading: group, items });
  }
  return sections;
}
