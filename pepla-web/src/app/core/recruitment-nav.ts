import { registerNav, type Access } from './nav';
import { PERM, ROLE } from './roles';

/** Hire needs the Recruitment module, the HR role and the Recruitment tick together (MOD-02 `allOf`). The group names stay in core/. */
export const HIRE_ACCESS: Access = { module: 'recruitment', allOf: [ROLE.hrStaff, PERM.recruitment] };

/** Offers: a Recruiter, or a person with the Approve offers tick (REC-UI-04 rule 1). */
export const OFFERS_ACCESS: Access = { module: 'recruitment', anyOf: [HIRE_ACCESS, { module: 'recruitment', allOf: [PERM.approveOffers] }] };

/** The hiring manager's page (NH-301): the manager role, Recruitment on, and not a Recruiter (a Recruiter has Candidates with its Mine filter). */
export const MANAGER_ACCESS: Access = { module: 'recruitment', roles: [ROLE.manager], noneOf: [HIRE_ACCESS] };
/** Recruitment settings: an Admin of a company with Recruitment on (REC-UI-06 rule 1). */
export const SETTINGS_ACCESS: Access = { module: 'recruitment', roles: ['admin'] };
export const SETTINGS_PAGES = [
  { path: 'stages', title: 'Stages', icon: 'list-ordered' },
  { path: 'seniority-levels', title: 'Seniority levels', icon: 'layers' },
  { path: 'interviews-per-level', title: 'Interviews per level', icon: 'messages-square' },
  { path: 'what-the-panel-scores', title: 'What the panel scores', icon: 'sliders-horizontal' },
  { path: 'not-hired', title: 'Not hired', icon: 'user-x' },
  { path: 'time-limits', title: 'Time limits', icon: 'timer' },
  { path: 'flags', title: 'Flags', icon: 'zap' },
  { path: 'mood-scale', title: 'Mood scale', icon: 'smile' },
] as const;

/** The Hire entries (REC-UI-01). Register once, before the first sidebar is built. */
export function registerRecruitmentNav(): void {
  registerNav([
    { id: 'rec-roles', group: 'Hire', label: 'Roles', icon: 'briefcase', route: '/hire/roles', order: 1, ...HIRE_ACCESS },
    { id: 'rec-pipeline', group: 'Hire', label: 'Pipeline', icon: 'columns-3', route: '/hire/pipeline', order: 2, ...HIRE_ACCESS },
    { id: 'rec-candidates', group: 'Hire', label: 'Candidates', icon: 'user-search', route: '/hire/candidates', order: 3, ...HIRE_ACCESS },
    { id: 'rec-mine', group: 'Hire', label: 'My candidates', icon: 'users', route: '/hire/mine', order: 5, ...MANAGER_ACCESS },
    { id: 'rec-offers', group: 'Hire', label: 'Offers', icon: 'handshake', route: '/hire/offers', order: 4, ...OFFERS_ACCESS },
    // the Recruitment settings group (REC-UI-06 step A).
    ...SETTINGS_PAGES.map((p, i) => ({ id: `rec-settings-${p.path}`, group: 'Recruitment settings' as const, label: p.title, icon: p.icon, route: `/hire/settings/${p.path}`, order: i + 1, ...SETTINGS_ACCESS })),
  ]);
}
