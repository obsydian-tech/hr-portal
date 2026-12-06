import type { LearnDemoText, LearnTab } from '../learn.types';

// words copied from the kit's Platform page.
export type PlatKey = 'mod' | 'tpl' | 'hol' | 'roles';
export const PLATFORM_DEMOS: Record<PlatKey, LearnDemoText> = {
  mod: {
    eyebrow: 'Modules',
    title: 'Modules switched on for each company.',
    lead: 'Employee Records come with every company. Recruitment, Onboarding and Offboarding, Leave Management and Compliance Management are switched on by Naleko after the onboarding call. The sidebar follows the settings.',
    points: [
      { text: 'Employee Records with every company' },
      { text: 'Other modules switched on by Naleko' },
      { text: 'Sidebar and Today list follow the modules' },
      { text: 'HR Help Desk and Performance Management coming soon' },
      { text: 'Each change logged' },
    ],
  },
  tpl: {
    eyebrow: 'Templates and checklists',
    title: 'Hiring stages and checklists set in Settings.',
    lead: 'Hiring stages, onboarding checklists and document lists are templates. HR edits them in Settings, without code, and new hires get the current version.',
    points: [
      { text: 'Hiring stages set per company' },
      { text: 'Onboarding checklists and document lists as templates' },
      { text: 'Edited in Settings, without code' },
      { text: 'New hires get the current template' },
      { text: 'Every template change logged' },
    ],
  },
  hol: {
    eyebrow: 'Leave types and holidays',
    title: 'South African defaults. Company changes in Settings.',
    lead: 'BCEA leave types and South African public holidays are ready on day one. Companies add their own leave types and days off in Settings.',
    points: [
      { text: 'BCEA leave types ready on day one' },
      { text: 'South African public holidays included' },
      { text: 'Company leave types added in Settings' },
      { text: 'Company days off added to the team calendar' },
    ],
  },
  roles: {
    eyebrow: 'Roles and access',
    title: 'Each role sees its own modules and records.',
    lead: 'There are five roles: Administrator, HR, Manager, Employee and Guest. Access follows the role and the modules switched on for the company.',
    points: [
      { text: 'Administrator, HR, Manager, Employee and Guest' },
      { text: 'Each role sees only its own modules and records' },
      { text: 'Permissions added to a role for Recruitment, IT and offers' },
      { text: 'Access changes logged' },
    ],
  },
};
export const PLATFORM_TABS: readonly LearnTab[] = [
  { id: 'modules', label: 'Modules' },
  { id: 'templates', label: 'Templates and checklists' },
  { id: 'holidays', label: 'Leave types and holidays' },
  { id: 'roles', label: 'Roles and access' },
  { id: 'questions', label: 'Questions' },
];
