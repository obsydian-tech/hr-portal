import type { Co, Who } from '../rec-ui/harness';
import { WHO as REC_UI } from '../rec-ui/harness';
import type { SettingsFake } from './settings-fake';

/**
 * REC-UI-06 step A (NH-232): the people, the seven pages and each company's live settings for the screen tests.
 * Spec: onboarding-cards/specs/NH-232.md rules 1 to 7. All names are made up.
 */

const PASSWORD = 'winter-protea-2026';
const SUNBIRD = 'sunbird-bakery.co.za';
const person = (email: string, given: string, family: string, groups: string[], company: Co, lands: Who['lands']): Who => ({
  email: `${email}@${SUNBIRD}`, givenName: given, familyName: family, groups, password: PASSWORD, company, lands, full: `${given} ${family}`,
});

/** The spec's people (AC-1): who gets in, and who does not. */
export const P = {
  adminA: person('zodwa.admin', 'Zodwa', 'Mthembu', ['admin'], 'A', '/admin/ask-batsi'),
  adminHrA: person('ayanda.adminhr', 'Ayanda', 'Nxumalo', ['admin', 'hr_staff'], 'A', '/hr'),
  adminRecA: person('busisiwe.adminrec', 'Busisiwe', 'Khumalo', ['admin', 'hr_staff', 'perm-recruitment'], 'A', '/hr'),
  recruiterA: REC_UI.recruiterA,
  hrA: REC_UI.hrNoTickA,
  /** A hiring manager: the app lets a manager in only with a role it opens (ONB-23), so this one is also an employee. */
  managerA: person('refilwe.manager', 'Refilwe', 'Sithole', ['manager', 'employee'], 'A', '/start'),
  employeeA: REC_UI.employeeA,
  adminB: person('lindiwe.adminb', 'Lindiwe', 'Mabena', ['admin'], 'B', '/admin/ask-batsi'),
  adminC: person('themba.adminc', 'Themba', 'Zwane', ['admin'], 'C', '/admin/ask-batsi'),
} satisfies Record<string, Who>;
export const ADMINS_A = [P.adminA, P.adminHrA, P.adminRecA];
export const KEPT_OUT = [P.recruiterA, P.hrA, P.managerA, P.employeeA, P.adminC];

export type PageDef = {
  path: string; title: string; type: string; kit: string; description: string | null; reset: boolean; save: string | null;
  /** Other settings the page reads with its own (rule 7). */
  alsoReads: string[];
};
/** The seven pages in the kit's order (rule 2), with what rule 3 and rule 7 say about each. */
export const PAGES: PageDef[] = [
  { path: 'stages', title: 'Stages', type: 'STAGE_CONFIG', kit: 'Stage setup', description: 'Turn hiring stages on or off. Candidates skip a stage that is off and move to the next one that is on.', reset: true, save: 'Save changes', alsoReads: ['SLA_THRESHOLDS'] },
  { path: 'seniority-levels', title: 'Seniority levels', type: 'SENIORITY_PROFILES', kit: 'Seniority levels', description: null, reset: false, save: 'Save levels', alsoReads: [] },
  { path: 'interviews-per-level', title: 'Interviews per level', type: 'PANEL_CONFIG', kit: 'Interviews per level', description: null, reset: false, save: 'Save changes', alsoReads: ['INTERVIEW_TYPES', 'SENIORITY_PROFILES'] },
  { path: 'what-the-panel-scores', title: 'What the panel scores', type: 'SCORING_WEIGHTS', kit: 'Scoring weights', description: null, reset: false, save: null, alsoReads: [] },
  { path: 'not-hired', title: 'Not hired', type: 'REJECTION_RULES', kit: 'Not hired', description: 'Not hired always carries a reason.', reset: true, save: 'Save changes', alsoReads: ['SENIORITY_PROFILES'] },
  { path: 'time-limits', title: 'Time limits', type: 'SLA_THRESHOLDS', kit: 'SLA thresholds', description: null, reset: true, save: 'Save changes', alsoReads: [] },
  { path: 'mood-scale', title: 'Mood scale', type: 'SENTIMENT_SCALE', kit: 'Mood scale', description: null, reset: true, save: 'Save changes', alsoReads: [] },
];
export const page = (path: string): PageDef => PAGES.find((p) => p.path === path)!;
export const EDITABLE = PAGES.filter((p) => p.save);

/** A key no app knows, with a nested value: every save must send it back exactly (rule 4, AC-4). */
export const UNKNOWN = { zzKeptKey: { nested: [1, { deep: 'kept as read' }, null], flag: false } };

/** Company A's live settings: every key rule 4 names, plus UNKNOWN, at different versions. Levels are stored out of order. */
export function liveA(): Record<string, { version: number; data: any }> {
  return {
    STAGE_CONFIG: { version: 3, data: { screening: true, ...UNKNOWN } },
    SENIORITY_PROFILES: { version: 4, data: { levels: [
      { key: 'MID', label: 'Associate', order: 2 }, { key: 'JUNIOR', label: 'Graduate', order: 1 }, { key: 'SENIOR', label: 'Lead', order: 3 },
    ], ...UNKNOWN } },
    INTERVIEW_TYPES: { version: 2, data: {
      types: [
        { key: 'PHONE_SCREEN', label: 'Phone call', optional: false, default_length_minutes: 30 }, { key: 'TECHNICAL', label: 'Skills test', optional: false },
        { key: 'BEHAVIORAL', label: 'Values', optional: true, default_length_minutes: 60 },
      ],
      requiredByLevel: { JUNIOR: ['PHONE_SCREEN'], MID: ['PHONE_SCREEN', 'TECHNICAL'], SENIOR: ['PHONE_SCREEN', 'TECHNICAL', 'BEHAVIORAL'] }, ...UNKNOWN,
    } },
    PANEL_CONFIG: { version: 6, data: {
      panelSize: { JUNIOR: 2, MID: 3, SENIOR: 5 }, guestAllowed: true, hrMayEnterForMember: false, interview_emails: 'ON', candidate_interview_emails: 'OFF', ...UNKNOWN,
    } },
    SCORING_WEIGHTS: { version: 5, data: {
      scale: { min: 1, max: 5 }, defaultCriteria: [{ key: 'technical', label: 'Technical skills' }, { key: 'communication', label: 'Communication' }, { key: 'safety', label: 'Safety on site' }],
      weights: null, ...UNKNOWN,
    } },
    REJECTION_RULES: { version: 2, data: {
      decider: { JUNIOR: 'HR_OR_HM', MID: 'HR_ONLY', SENIOR: 'HR_OR_HM' },
      reasons: ['NOT_RIGHT_SKILLS', 'NOT_RIGHT_EXPERIENCE', 'CHOSE_ANOTHER', 'WITHDREW', 'SALARY_MISMATCH', 'DID_NOT_ATTEND', 'ROLE_CLOSED', 'OTHER'],
      secondConfirmation: { JUNIOR: false, MID: true, SENIOR: false }, reviewVoteLevel: 'STRONG_NO', reviewBelowScore: 2.5, ...UNKNOWN,
    } },
    SLA_THRESHOLDS: { version: 8, data: {
      APPLIED: 24, SCREENING: 48, INTERVIEW: 72, OFFER: 30, TECHNICAL_INTERVIEW: 96,
      stageLimitHours: { JUNIOR: 72, MID: 72, SENIOR: 96 }, riskPoints: [50, 75, 100], quietAfterDays: 6, strongScoreAtLeast: 4.5, feedbackDueHours: 36,
      engagementLimitDays: 7, interviewMissedAfterHours: 24, offerExpiryWarningDays: 3, ...UNKNOWN,
    } },
    SENTIMENT_SCALE: { version: 3, data: { moods: [
      { key: 'VERY_INTERESTED', label: 'Keen', atRisk: false }, { key: 'INTERESTED', label: 'Warm', atRisk: false }, { key: 'NEUTRAL', label: 'Unsure', atRisk: false },
      { key: 'HESITANT', label: 'Doubtful', atRisk: true }, { key: 'DISENGAGED', label: 'Gone quiet', atRisk: true },
    ], ...UNKNOWN } },
  };
}

/** Company B's own live settings: other values, other versions, so a page that shows A's is seen. */
export function liveB(): Record<string, { version: number; data: any }> {
  return {
    STAGE_CONFIG: { version: 11, data: { screening: false } },
    SENIORITY_PROFILES: { version: 12, data: { levels: [{ key: 'JUNIOR', label: 'Trainee', order: 1 }, { key: 'MID', label: 'Specialist', order: 2 }, { key: 'SENIOR', label: 'Principal', order: 3 }] } },
    INTERVIEW_TYPES: { version: 13, data: { types: [{ key: 'PHONE_SCREEN', label: 'Call', optional: false }], requiredByLevel: { JUNIOR: [], MID: ['PHONE_SCREEN'], SENIOR: ['PHONE_SCREEN'] } } },
    PANEL_CONFIG: { version: 14, data: { panelSize: { JUNIOR: 7, MID: 8, SENIOR: 9 } } },
    SCORING_WEIGHTS: { version: 15, data: { scale: { min: 1, max: 5 }, defaultCriteria: [{ key: 'driving', label: 'Driving record' }], weights: null } },
    REJECTION_RULES: { version: 16, data: {
      decider: { JUNIOR: 'HR_ONLY', MID: 'HR_ONLY', SENIOR: 'HR_ONLY' }, reasons: ['NOT_RIGHT_SKILLS', 'NOT_RIGHT_EXPERIENCE', 'CHOSE_ANOTHER', 'WITHDREW', 'SALARY_MISMATCH', 'DID_NOT_ATTEND', 'ROLE_CLOSED', 'OTHER'],
      secondConfirmation: { JUNIOR: true, MID: true, SENIOR: true }, reviewVoteLevel: null, reviewBelowScore: null,
    } },
    SLA_THRESHOLDS: { version: 17, data: { APPLIED: 120, SCREENING: 48, INTERVIEW: 240, OFFER: 96 } },
    SENTIMENT_SCALE: { version: 18, data: { moods: [{ key: 'VERY_INTERESTED', label: 'Eager', atRisk: false }, { key: 'DISENGAGED', label: 'Cold', atRisk: true }] } },
  };
}

/** Puts the companies' live settings in the fake (C has none: Recruitment is off there). */
export function seed(fake: SettingsFake, a = liveA(), b = liveB()): void {
  for (const [t, v] of Object.entries(a)) fake.put('A', t, v.version, v.data);
  for (const [t, v] of Object.entries(b)) fake.put('B', t, v.version, v.data);
}
/** Empties a company's settings (nothing saved yet). */
export function clear(fake: SettingsFake, co: Co): void {
  for (const k of Object.keys(fake.store[co])) delete fake.store[co][k];
}
