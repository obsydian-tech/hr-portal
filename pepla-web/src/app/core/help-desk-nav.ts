import { registerNav, type Access } from './nav';
import { ROLE } from './roles';

const module = 'help_desk';
export const OPEN = 'help-desk-open';
export const ANSWERS = 'help-desk-answers';
export const FACTS: ReadonlySet<string> = new Set([OPEN, ANSWERS]);

const STAFF = [ROLE.employee, ROLE.manager];
/** The Ask HR entries: staff when open; staff who are also HR or an Administrator whenever the module is on (D-459.8). */
export const ASK_ENTRY: Access = { module, roles: STAFF, anyOf: [{ roles: [ROLE.hrStaff, ROLE.admin] }, { fact: OPEN }] };
/** The pages: HR may also open them by link (D-459.3). */
export const ASK_ACCESS: Access = { module, anyOf: [{ roles: [ROLE.hrStaff] }, ASK_ENTRY] };
export const QUESTIONS_ACCESS: Access = { module, anyOf: [{ roles: [ROLE.hrStaff] }, { roles: [...STAFF, ROLE.admin], fact: ANSWERS }] };
export const ONE_QUESTION_ACCESS: Access = { module, roles: [ROLE.hrStaff, ROLE.admin, ...STAFF] };
export const DESK_HR_ACCESS: Access = { module, roles: [ROLE.hrStaff] };
export const DESK_ADMIN_ACCESS: Access = { module, roles: [ROLE.admin] };

export function registerHelpDeskNav(): void {
  const g = { group: 'Help desk' } as const;
  registerNav([
    { id: 'hd-questions', ...g, label: 'Questions', icon: 'inbox', route: '/help-desk/questions', order: 1, ...QUESTIONS_ACCESS },
    { id: 'hd-answers', ...g, label: 'Company answers', icon: 'notebook-pen', route: '/help-desk/answers', order: 2, ...DESK_HR_ACCESS },
    { id: 'hd-ask', ...g, label: 'Ask HR', icon: 'life-buoy', route: '/ask-hr', order: 3, ...ASK_ENTRY },
    { id: 'hd-mine', ...g, label: 'My questions', icon: 'messages-square', route: '/ask-hr/questions', order: 4, ...ASK_ENTRY },
    { id: 'hd-topics', ...g, label: 'Topics', icon: 'layers', route: '/help-desk/settings/topics', order: 5, ...DESK_ADMIN_ACCESS },
    { id: 'hd-times', ...g, label: 'Reply times and emails', icon: 'clock', route: '/help-desk/settings/times', order: 6, ...DESK_ADMIN_ACCESS },
    { id: 'hd-private', ...g, label: 'Private matters', icon: 'shield', route: '/help-desk/settings/private', order: 7, ...DESK_ADMIN_ACCESS },
    { id: 'hd-open', ...g, label: 'Open to staff', icon: 'rocket', route: '/help-desk/settings/open', order: 8, ...DESK_ADMIN_ACCESS },
  ]);
}
