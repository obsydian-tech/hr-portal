/** The group names a sign-in carries (core/roles.ts), written out so the tests do not read them from the app. */
export const PERM_RECRUITMENT = 'perm-recruitment';
export const PERM_APPROVE = 'perm-approve-offers';
export type Group = 'hr_staff' | 'admin' | 'manager' | 'employee' | typeof PERM_RECRUITMENT | typeof PERM_APPROVE;

/** Every place in the menu on 2 Jan 2027, by id. The written-out lists below are judged on these only, so a page added later moves none of them. */
export const KNOWN = [
  'hr-today', 'hr-documents', 'hr-people', 'employee-today', 'employee-onboarding', 'employee-my-details', 'manager-my-team',
  'admin-set-up', 'admin-requests', 'admin-company', 'admin-logo-colour', 'admin-ask-batsi', 'admin-users',
  'rec-roles', 'rec-pipeline', 'rec-candidates', 'rec-mine', 'rec-offers',
  ...['stages', 'seniority-levels', 'interviews-per-level', 'what-the-panel-scores', 'not-hired', 'time-limits', 'flags', 'mood-scale'].map((s) => `rec-settings-${s}`),
  'hd-questions', 'hd-answers', 'hd-ask', 'hd-mine', 'hd-topics', 'hd-times', 'hd-private', 'hd-open',
];

export type Who = { label: string; groups: Group[]; open?: false; answers?: true; paused?: true; words: string[]; more?: string[]; settings?: [company: number, recruitment: number, desk: number]; groupsHold?: Record<string, string[]>; lands?: Record<string, string> };
const HIRE = ['Roles', 'Pipeline', 'Candidates', 'Offers'];
const HR_DESK = ['Questions', 'Company answers'];
const ASK = ['Ask HR', 'My questions'];
/** Spec section 5, "What each person gets", all modules on. */
export const TABLE: Who[] = [
  { label: 'Employee, help desk open', groups: ['employee'], words: ['Today', 'My onboarding', 'My details', 'Help desk'], groupsHold: { 'Help desk': ASK }, lands: { 'Help desk': '/ask-hr' } },
  { label: 'Employee, help desk not open', groups: ['employee'], open: false, words: ['Today', 'My onboarding', 'My details'] },
  { label: 'Manager only', groups: ['manager'], words: ['My team', 'My candidates', 'Help desk'], groupsHold: { 'Help desk': ASK } },
  { label: 'Manager and employee', groups: ['manager', 'employee'], words: ['Today', 'My onboarding', 'My details', 'My team', 'My candidates', 'Help desk'] },
  { label: 'HR', groups: ['hr_staff'], words: ['Today', 'Documents', 'People', 'Help desk'], groupsHold: { 'Help desk': HR_DESK }, lands: { 'Help desk': '/help-desk/questions' } },
  { label: 'HR who approves offers', groups: ['hr_staff', PERM_APPROVE], words: ['Today', 'Documents', 'People', 'Offers', 'Help desk'] },
  { label: 'Recruiter', groups: ['hr_staff', PERM_RECRUITMENT], words: ['Today', 'Documents', 'People', 'Hire', 'Help desk'], groupsHold: { Hire: HIRE, 'Help desk': HR_DESK }, lands: { Hire: '/hire/roles' } },
  { label: 'Recruiter and Administrator', groups: ['hr_staff', 'admin', PERM_RECRUITMENT], words: ['Today', 'Documents', 'People', 'Hire', 'Help desk'], settings: [5, 8, 4], groupsHold: { Hire: HIRE, 'Help desk': HR_DESK } },
  { label: 'HR staff (Recruiter) who are also employees', groups: ['hr_staff', 'employee', PERM_RECRUITMENT], words: ['Today', 'Documents', 'People', 'Hire', 'Help desk', 'My start page'], more: ['My onboarding', 'My details'], groupsHold: { Hire: HIRE, 'Help desk': [...HR_DESK, ...ASK] } },
  { label: 'Administrator only', groups: ['admin'], words: ['Change requests'], settings: [5, 8, 4] },
  { label: 'Administrator only, the company paused', groups: ['admin'], paused: true, words: ['Change requests'], settings: [4, 8, 4] },
  // Questions needs a staff role or the Administrator role, and the help desk's answer that this person answers a topic.
  { label: 'Administrator who answers a help desk topic', groups: ['admin'], answers: true, words: ['Change requests', 'Questions'], settings: [5, 8, 4] },
  { label: 'Administrator who approves offers', groups: ['admin', PERM_APPROVE], words: ['Change requests', 'Offers'], settings: [5, 8, 4] },
  { label: 'Employee who approves offers', groups: ['employee', PERM_APPROVE], words: ['Today', 'My onboarding', 'My details', 'Offers', 'Help desk'] },
  { label: 'HR who is also a manager, no Recruitment tick', groups: ['hr_staff', 'manager'], words: ['Today', 'Documents', 'People', 'My candidates', 'Help desk'], groupsHold: { 'Help desk': [...HR_DESK, ...ASK] } },
  { label: 'Manager who approves offers', groups: ['manager', PERM_APPROVE], words: ['My team', 'Hire', 'Help desk'], groupsHold: { Hire: ['Offers', 'My candidates'] }, lands: { Hire: '/hire/offers' } },
];
