/**
 * The ONE company that appears in help pictures and walkthrough videos.
 *
 * Everything here is made up. It is public (the repo is public), so never put
 * a real person, company, ID number, bank account or phone number here.
 * South African by default (day zero is South Africa only).
 *
 * When journeys run against pepla-dev, the dev seed creates this same company
 * and these same people, so names and counts never change between retakes.
 */
export const HELP_COMPANY = {
  name: 'Sunbird Bakery (Pty) Ltd',
  shortName: 'Sunbird Bakery',
  city: 'Gqeberha',
  country: 'ZA',
  currency: 'ZAR',
} as const;

export type HelpRole = 'Admin' | 'HR' | 'Manager' | 'Employee';

/** Fake people. Emails use example.com, which can never receive mail. */
export const HELP_PEOPLE = [
  { key: 'admin', name: 'Nomsa Dlamini', role: 'Admin', title: 'Owner', email: 'nomsa@example.com' },
  { key: 'hr', name: 'Pieter van Wyk', role: 'HR', title: 'People and payroll', email: 'pieter@example.com' },
  { key: 'manager', name: 'Ayesha Patel', role: 'Manager', title: 'Head baker', email: 'ayesha@example.com' },
  { key: 'employee', name: 'Sipho Mokoena', role: 'Employee', title: 'Baker', email: 'sipho@example.com' },
  { key: 'employee2', name: 'Lerato Nkosi', role: 'Employee', title: 'Shop assistant', email: 'lerato@example.com' },
  { key: 'employee3', name: 'Johan Botha', role: 'Employee', title: 'Delivery driver', email: 'johan@example.com' },
  { key: 'new', name: 'Thandi Mahlangu', role: 'Employee', title: 'Junior baker (starting soon)', email: 'thandi@example.com' },
] as const satisfies ReadonlyArray<{ key: string; name: string; role: HelpRole; title: string; email: string }>;

/**
 * Sunbird Bakery's new employees, as the employees API (GET /v1/employees)
 * returns them. HR home shows these in help pictures (ONB-02, HELP-01.2): the
 * sign-in journey and the HELP-01 reference both answer the API with exactly
 * this list. Only people from HELP_PEOPLE, HR partner Pieter van Wyk. Start
 * dates are around HELP_TODAY (2 March 2026). No phone or ID digits.
 */
export const HELP_NEW_EMPLOYEES = [
  {
    employee_id: 'sunbird-thandi-mahlangu',
    first_name: 'Thandi',
    last_name: 'Mahlangu',
    email: 'thandi@example.com',
    department: 'Bakery',
    stage: 'INVITED',
    planned_start_date: '2026-03-16',
    hr_staff_name: 'Pieter van Wyk',
  },
  {
    employee_id: 'sunbird-lerato-nkosi',
    first_name: 'Lerato',
    last_name: 'Nkosi',
    email: 'lerato@example.com',
    department: 'Shop',
    stage: 'ACTIVE',
    planned_start_date: '2026-03-09',
    hr_staff_name: 'Pieter van Wyk',
  },
  {
    employee_id: 'sunbird-johan-botha',
    first_name: 'Johan',
    last_name: 'Botha',
    email: 'johan@example.com',
    department: 'Delivery',
    stage: 'DOCUMENTS_SUBMITTED',
    planned_start_date: '2026-03-02',
    hr_staff_name: 'Pieter van Wyk',
  },
  {
    employee_id: 'sunbird-sipho-mokoena',
    first_name: 'Sipho',
    last_name: 'Mokoena',
    email: 'sipho@example.com',
    department: 'Bakery',
    stage: 'VERIFIED',
    planned_start_date: '2026-02-16',
    hr_staff_name: 'Pieter van Wyk',
  },
] as const;

/**
 * The step the API answers for each of those people (ONB-09), by employee_id: the same step their
 * stage gives. A separate export, because HELP_NEW_EMPLOYEES is locked exactly as HELP-01.2 left it.
 */
export const HELP_NEW_EMPLOYEE_STEPS: Readonly<Record<string, 'INVITED' | 'DOCUMENTS' | 'IN_REVIEW' | 'VERIFIED'>> = {
  'sunbird-thandi-mahlangu': 'INVITED',
  'sunbird-lerato-nkosi': 'DOCUMENTS',
  'sunbird-johan-botha': 'IN_REVIEW',
  'sunbird-sipho-mokoena': 'VERIFIED',
};

/**
 * Johan Botha's page (GET /v1/employees/{id}/verifications), as HELP-02 shows it: In review, two
 * documents uploaded before HELP_TODAY, no phone. Job title comes from HELP_PEOPLE.
 *
 * The ID number is made up and can never belong to a real person: its birth month is 00 and it
 * fails the ID check digit.
 */
const JOHAN_ID_NUMBER = '8500015009087';
/** ONB-14: no answer holds the full number now; the made-up one stays here so the checks on it (help-02) can still look at it. */
export const HELP_MADE_UP_ID_NUMBERS = { johan: JOHAN_ID_NUMBER } as const;
const JOHAN_UPLOADED = '2026-02-26T08:00:00Z';

export const HELP_JOHAN_DETAIL = (() => {
  const person = HELP_PEOPLE.find((p) => p.email === 'johan@example.com')!;
  const employee = HELP_NEW_EMPLOYEES.find((e) => e.email === person.email)!;
  return {
    employee: { ...employee, step: HELP_NEW_EMPLOYEE_STEPS[employee.employee_id], phone: '', job_title: person.title },
    documents: [
      {
        document_id: 'sunbird-johan-id',
        document_type: 'NATIONAL_ID',
        file_name: 'johan-id.pdf',
        uploaded_at: JOHAN_UPLOADED,
        check: 'MATCHES',
        hr_decision: null,
        hr_decided_at: null,
        verification: { id_number_last4: JOHAN_ID_NUMBER.slice(-4), id_number_available: true },
      },
      {
        document_id: 'sunbird-johan-bank',
        document_type: 'BANK_CONFIRMATION',
        file_name: 'johan-bank-letter.pdf',
        uploaded_at: JOHAN_UPLOADED,
        check: 'NEEDS_A_LOOK',
        hr_decision: null,
        hr_decided_at: null,
        verification: null,
      },
    ],
  };
})();

/**
 * HELP-03 · HR checks a document. Johan Botha's two HELP-02 documents as Documents to check and the
 * document page answer them, and HR's two decisions. Built from HELP_JOHAN_DETAIL, nothing typed twice.
 * The bank letter was a dark photo: nothing but the account holder was read, so no account number or
 * bank name exists here.
 */
const JOHAN_CHECKED = JOHAN_UPLOADED;
export const HELP_DOCUMENT_REASON = 'The account number cannot be read. Upload a clearer copy of the bank letter.';
export const HELP_DOCUMENT_DECIDED_AT: Readonly<Record<string, string>> = {
  'sunbird-johan-id': '2026-03-02T07:00:00Z',
  'sunbird-johan-bank': '2026-03-02T07:05:00Z',
};

export const HELP_WAITING_DOCUMENTS = (() => {
  const e = HELP_JOHAN_DETAIL.employee;
  return HELP_JOHAN_DETAIL.documents.map((d) => ({
    document_id: d.document_id,
    employee_id: e.employee_id,
    employee_name: `${e.first_name} ${e.last_name}`,
    document_type: d.document_type,
    check: d.check,
    arrived_at: d.uploaded_at,
  }));
})();

export const HELP_DOCUMENT_PAGES = (() => {
  const e = HELP_JOHAN_DETAIL.employee;
  const [id, bank] = HELP_JOHAN_DETAIL.documents;
  const base = (d: typeof id | typeof bank) => ({
    document: { document_id: d!.document_id, employee_id: e.employee_id, document_type: d!.document_type, file_name: d!.file_name, uploaded_at: d!.uploaded_at, ocr_completed_at: JOHAN_CHECKED },
    employee: { employee_id: e.employee_id, first_name: e.first_name, last_name: e.last_name },
    check: d!.check,
    hr_decision: null,
    hr_decided_at: null,
  });
  return {
    [id!.document_id]: {
      ...base(id),
      verification: { confidence: 96, extracted_data: { name: e.first_name, surname: e.last_name, id_number_last4: id!.verification!.id_number_last4, id_number_available: true } },
      comparisons: [{ field: 'SURNAME', result: 'AGREES' }, { field: 'ID_NUMBER', result: 'AGREES' }],
    },
    [bank!.document_id]: {
      ...base(bank),
      verification: { confidence: 40, extracted_data: { account_holder: `${e.first_name[0]} ${e.last_name}`, bank_name: null, account_number: null, branch_code: null, account_type: null } },
      comparisons: [{ field: 'ACCOUNT_HOLDER', result: 'AGREES' }],
    },
  } as Record<string, unknown>;
})();

/**
 * HELP-04 · HR adds a new employee. Pieter van Wyk registers Thandi Mahlangu, opens her page and
 * resends her invite link. Built from HELP_PEOPLE and HELP_NEW_EMPLOYEES, nothing typed twice.
 * Phone, department, job title and staff ID are the card's sample values. The phone
 * number cannot be anyone's. Values that hold it are functions, so the fixture's exported strings
 * still hold no phone number (HELP-02 and HELP-03 AC-5).
 */
const THANDI_PERSON = HELP_PEOPLE.find((p) => p.key === 'new')!;
const THANDI_ROW = HELP_NEW_EMPLOYEES.find((e) => e.email === THANDI_PERSON.email)!;
const HELP_HR_PERSON = HELP_PEOPLE.find((p) => p.key === 'hr')!;
const DUMMY_PHONE = '000 000 0000';

export const HELP_HR_PARTNERS = [{ id: 'sunbird-pieter-van-wyk', name: HELP_HR_PERSON.name, staffId: 'HR-001', email: HELP_HR_PERSON.email }] as const;

/** What HR types and chooses on the four steps. */
export const helpNewEmployeeForm = () => ({
  firstName: THANDI_ROW.first_name,
  lastName: THANDI_ROW.last_name,
  email: THANDI_ROW.email,
  phone: DUMMY_PHONE,
  department: 'Operations',
  jobTitle: 'Junior baker',
  startDate: THANDI_ROW.planned_start_date,
});

/** POST /v1/employees answers 201 with this; the welcome email is sent. */
export const HELP_REGISTERED = { employee: { employee_id: THANDI_ROW.employee_id }, email: { sent: true } } as const;

/** Thandi's page (GET /v1/employees/{id}/verifications): Invited, nothing uploaded yet. */
export const helpThandiDetail = () => {
  const f = helpNewEmployeeForm();
  return {
    employee: {
      employee_id: THANDI_ROW.employee_id, first_name: f.firstName, last_name: f.lastName, email: f.email, phone: f.phone,
      department: f.department, job_title: f.jobTitle, step: 'INVITED', planned_start_date: f.startDate, hr_staff_name: HELP_HR_PERSON.name,
    },
    documents: [] as unknown[],
  };
};

/** Her invite link before and after Resend link. Fixed times, never the clock. */
export const HELP_INVITE = {
  sent: { status: 'ok', sentAt: '2026-03-02T09:00:00+02:00', expiresAt: '2026-03-09T09:00:00+02:00', sentTo: THANDI_ROW.email },
  resent: { status: 'ok', sentAt: '2026-03-02T09:05:00+02:00', expiresAt: '2026-03-09T09:05:00+02:00', sentTo: THANDI_ROW.email, email: { sent: true } },
} as const;

/**
 * INT-UI-04.3 (NH-319): the link a panel guest opens before the interview (GET /v1/scoring-links/<token>).
 * Made up. The token is not a secret and not a real token shape. The criteria are the server's default
 * list (lambda/shared/recruitment-settings.mjs). 10:00 on 3 Mar 2026 in Johannesburg, the day after the
 * help clock's "today"; the link expires 7 days after a link made at the help clock's 2 Mar 09:00.
 */
export const HELP_GUEST_LINK = {
  token: 'sunbird-guest-link',
  answer: {
    candidate_first: 'Zanele',
    candidate_last: 'Khumalo',
    role_title: 'Shop assistant',
    interview_type: 'BEHAVIORAL',
    interview_at: '2026-03-03T08:00:00Z',
    criteria: [
      { key: 'technical', label: 'Technical' },
      { key: 'communication', label: 'Communication' },
      { key: 'culturalFit', label: 'Cultural fit' },
      { key: 'problemSolving', label: 'Problem solving' },
    ],
    expires_at: '2026-03-09T07:00:00Z',
    open: false,
  },
} as const;

/**
 * HELP-05 · The new employee gets ready.
 */
const THANDI_PARTNER = HELP_PEOPLE.find((p) => p.key === 'hr')!;
export const HELP_THANDI_LINK = {
  token: 'sunbird-thandi-link',
  lookup: { status: 'ok', company: HELP_COMPANY.name, firstName: THANDI_ROW.first_name, email: THANDI_ROW.email, startDate: THANDI_ROW.planned_start_date, hrPartnerName: THANDI_PARTNER.name },
} as const;
export const HELP_THANDI_PASSWORD = 'Golden-Crust-Loaves-7';
export const HELP_THANDI_ME = {
  firstName: THANDI_ROW.first_name,
  company: HELP_COMPANY.name,
  department: 'Operations',
  startDate: THANDI_ROW.planned_start_date,
  documentsDue: '2026-03-09',
  step: 'DOCUMENTS',
} as const;
export const HELP_THANDI_CONSENTED_AT = '2026-03-02T09:00:00+02:00';
export const HELP_THANDI_FILES = { id: 'thandi-id.pdf', bank: 'thandi-bank-letter.pdf', bankAgain: 'thandi-bank-letter-new.pdf' } as const;
export const HELP_UPLOAD_HOST = 'sunbird-uploads.example.com';
export const helpThandiDocuments = (stage: 'start' | 'sent-back') => ({
  documents: [
    stage === 'start'
      ? { type: 'NATIONAL_ID', required: true, state: 'NOT_UPLOADED', files: [] }
      : { type: 'NATIONAL_ID', required: true, state: 'WITH_HR', files: [{ fileName: HELP_THANDI_FILES.id, uploadedAt: '2026-03-02T09:01:00+02:00', state: 'WITH_HR' }] },
    stage === 'start'
      ? { type: 'BANK_CONFIRMATION', required: true, state: 'NOT_UPLOADED', files: [] }
      : {
          type: 'BANK_CONFIRMATION', required: true, state: 'SENT_BACK',
          files: [{ fileName: HELP_THANDI_FILES.bank, uploadedAt: '2026-03-02T09:02:00+02:00', state: 'SENT_BACK', returnedAt: '2026-03-02T09:05:00+02:00', returnedBy: THANDI_PARTNER.name, reason: HELP_DOCUMENT_REASON }],
        },
    { type: 'MATRIC_CERTIFICATE', required: false, state: 'NOT_UPLOADED', files: [] },
    { type: 'TERTIARY_QUALIFICATION', required: false, state: 'NOT_UPLOADED', files: [] },
  ],
});

/**
 * NH-288 step B · Help pictures "Schedule an interview". Pieter van Wyk (HR, with the Recruiter tick, Recruitment on)
 * books a behavioral interview for Zanele Khumalo: the same candidate, role, type and time as HELP_GUEST_LINK, so the
 * two picture sets tell one story. Made up. Nothing is saved in the company settings, so the server's defaults apply
 * and candidate and guest emails are off. NH-290 (Cancel an interview) reuses these exports.
 */
const SCHEDULE_HR = HELP_PEOPLE.find((p) => p.key === 'hr')!;
const SCHEDULE_PANEL = HELP_PEOPLE.filter((p) => ['admin', 'hr', 'manager'].includes(p.key));
const SCHEDULE_CHOSEN = HELP_PEOPLE.find((p) => p.key === 'manager')!;
const ZANELE_ID = 'sunbird-zanele-khumalo';
const personId = (name: string) => `sunbird-${name.toLowerCase().replace(/ /g, '-')}`;
const SCHEDULE_PLACE = 'Sunbird Bakery, Main Road shop';
const BOOKED_ID = 'sunbird-zanele-behavioral';

/** The Recruiter's fake sign-in: HR with the Recruiter tick, and the modules Sunbird Bakery has. */
export const HELP_RECRUITER = {
  email: SCHEDULE_HR.email,
  givenName: 'Pieter',
  familyName: 'van Wyk',
  groups: ['hr_staff', 'perm-recruitment'],
  password: 'Rye-Loaf-Morning-4',
  modules: ['onboarding', 'recruitment'],
} as const;
/** Zanele's record (GET /v1/candidates/{id}): a junior shop assistant at the Interview stage. */
export const HELP_ZANELE_RECORD = {
  id: ZANELE_ID,
  candidateId: ZANELE_ID,
  firstName: HELP_GUEST_LINK.answer.candidate_first,
  lastName: HELP_GUEST_LINK.answer.candidate_last,
  email: 'zanele@example.com',
  stage: 'INTERVIEW',
  role_id: 'sunbird-role-shop-assistant',
  role_title: HELP_GUEST_LINK.answer.role_title,
  level: 'JUNIOR',
  applied_at: '2026-02-23T09:00:00+02:00',
  stage_entered_at: '2026-02-27T09:00:00+02:00',
  next_step: null,
  can_move: true,
  can_decide: true,
} as const;
/** The role choices (GET /v1/roles/options): the server's default levels, criteria and panel sizes. */
export const HELP_ROLE_OPTIONS = {
  departments: [],
  levels: [{ key: 'JUNIOR', label: 'Junior', order: 1 }, { key: 'MID', label: 'Mid', order: 2 }, { key: 'SENIOR', label: 'Senior', order: 3 }],
  criteria: HELP_GUEST_LINK.answer.criteria,
  panel_size_by_level: { JUNIOR: 2, MID: 3, SENIOR: 4 },
  screening: true,
  hiring_managers: [],
} as const;
/** The people read (GET /v1/panel-members, never with candidateId). */
export const HELP_PANEL_MEMBERS = {
  members: SCHEDULE_PANEL.map((p) => ({ id: personId(p.name), name: p.name, email: p.email, role: 'System User', tenantId: 'sunbird-bakery', accessType: 'SYSTEM_ACCOUNT' })),
  total: SCHEDULE_PANEL.length,
  candidateId: null,
};
/** What Pieter chooses in the drawer, in the drawer's own words. */
export const HELP_SCHEDULE_FORM = {
  type: 'Behavioral',
  date: '3 Mar 2026',
  time: '10:00',
  length: '1 hour',
  where: 'In person',
  place: SCHEDULE_PLACE,
  panel: [SCHEDULE_CHOSEN.name],
} as const;
/** The booking (POST /v1/candidates/{id}/interviews): the body the drawer sends and the server's answer. */
export const HELP_SCHEDULE_BOOKING = {
  candidateId: ZANELE_ID,
  body: { type: HELP_GUEST_LINK.answer.interview_type, at: '2026-03-03T10:00:00+02:00', length_minutes: 60, where: 'IN_PERSON', place: SCHEDULE_PLACE, panel: [personId(SCHEDULE_CHOSEN.name)] },
  answer: { interview_id: BOOKED_ID, status: 'SCHEDULED', sequence: 1 },
} as const;
/** Zanele's interviews (GET /v1/candidates/{id}/interviews) before and after the booking. A junior needs one (Phone screen). */
export const HELP_ZANELE_INTERVIEWS = {
  before: { interviews: [], required: { done: 0, total: 1 } },
  after: {
    interviews: [{
      id: BOOKED_ID, type: HELP_GUEST_LINK.answer.interview_type, at: HELP_GUEST_LINK.answer.interview_at, status: 'SCHEDULED',
      length_minutes: 60, where: 'IN_PERSON', place: SCHEDULE_PLACE, video_link: null, sequence: 1, closed_reason: null, closed_by_name: null, closed_at: null,
      can: { reschedule: true, cancel: true, did_not_happen: false, mark_done: false, capture_feedback: false },
      panel: [{ kind: 'PERSON', name: SCHEDULE_CHOSEN.name, feedback: 'WAITING', due_at: null, person_id: personId(SCHEDULE_CHOSEN.name) }],
      votes: [],
    }],
    required: { done: 0, total: 1 },
  },
} as const;
/** NH-348: the Schedule drawer's options read for Zanele with nothing saved (the server's built-in types, no company names, a junior's panel size). */
export const HELP_INTERVIEW_OPTIONS = {
  types: [{ key: 'PHONE_SCREEN', label: null }, { key: 'TECHNICAL', label: null }, { key: 'BEHAVIORAL', label: null }, { key: 'CULTURE_FIT', label: null }, { key: 'FINAL', label: null }],
  panel_size: 2,
  guest_allowed: true,
  interview_emails: 'OFF',
  candidate_interview_emails: 'OFF',
};
/** The settings reads (GET /v1/config?configType=…&active=true) when nothing is saved. */
export const helpDefaultConfig = (configType: 'INTERVIEW_TYPES' | 'PANEL_CONFIG') => ({ configType, version: null, isActive: false, data: {}, createdAt: null, updatedAt: null });
/** What the Recruiter's home and the record page read besides: nothing (no Batsi flags, drafts, proposals or offers). */
export const HELP_RECRUITER_EMPTY = {
  tiles: { tiles: [] },
  drafts: { drafts: [] },
  proposals: { items: [] },
  candidates: { candidates: [], counts: { all: 0, mine: 0, overdue: 0, due_soon: 0, not_hired: 0 } },
  offers: { offers: [] },
} as const;

/**
 * NH-290 step B · Help pictures "Cancel an interview". Pieter van Wyk cancels the Behavioral interview that the schedule pictures booked
 * (HELP_ZANELE_INTERVIEWS.after), choosing "Candidate asked". Made up. Reuses the NH-288 exports above; nothing is copied.
 */
/** What Pieter chooses in the Cancel dialog, in the dialog's own words. */
export const HELP_CANCEL_FORM = { reason: 'Candidate asked' } as const;
/** The cancel (PATCH /v1/candidates/{id}/interviews/{interviewId}): the body the dialog sends and the server's answer. */
export const HELP_CANCEL_ACTION = {
  candidateId: ZANELE_ID,
  interviewId: BOOKED_ID,
  body: { action: 'cancel', reason: 'CANDIDATE_ASKED' },
  answer: { interview_id: BOOKED_ID, status: 'CANCELLED', sequence: 2 },
} as const;
/** Zanele's interviews (GET /v1/candidates/{id}/interviews) after the cancel: the same interview, cancelled by Pieter, nothing left to do on it. */
export const HELP_ZANELE_INTERVIEWS_CANCELLED = {
  interviews: [{
    ...HELP_ZANELE_INTERVIEWS.after.interviews[0],
    status: 'CANCELLED', sequence: 2, closed_reason: HELP_CANCEL_ACTION.body.reason, closed_by_name: HELP_RECRUITER.givenName + ' ' + HELP_RECRUITER.familyName, closed_at: '2026-03-02T09:00:00+02:00',
    can: { reschedule: false, cancel: false, did_not_happen: false, mark_done: false, capture_feedback: false },
  }],
  required: { done: 0, total: 1 },
} as const;

/**
 * NH-295 step B · Help pictures "Read the panel scores". The Behavioral interview the schedule pictures booked (HELP_ZANELE_INTERVIEWS.after)
 * has happened: Ayesha Patel, the panel person the schedule chose, and the guest of the guest-link pictures (HELP_GUEST_LINK) have both given
 * feedback, so the interview is Done by itself. The next morning Pieter van Wyk reads the panel scores. Made up. Reuses the exports above.
 */
const SCORES_CHOSEN_ID = HELP_ZANELE_INTERVIEWS.after.interviews[0].panel[0].person_id;
const SCORES_GUEST_VOTER = 'GUEST#sunbird-guest-01';
const SCORES_CRITERIA = HELP_GUEST_LINK.answer.criteria;
/** Each vote's scores, by criterion key, in the criteria's order. */
const scoresOf = (n: readonly number[]) => Object.fromEntries(SCORES_CRITERIA.map((c, i) => [c.key, n[i]!])) as Record<string, number>;
const SCORES_VOTES = [
  { voter: SCORES_CHOSEN_ID, rating: 'YES', scores: scoresOf([4, 3, 4, 3]), at: '2026-03-03T09:30:00.000Z' },
  { voter: SCORES_GUEST_VOTER, rating: 'STRONG_YES', scores: scoresOf([5, 4, 5, 4]), at: '2026-03-03T10:15:00.000Z' },
] as const;
const scoresMean = (xs: readonly number[]) => Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10;
const SCORES_MEANS = SCORES_CRITERIA.map((c) => scoresMean(SCORES_VOTES.map((v) => v.scores[c.key]!)));
const SCORES_OVERALL = scoresMean(SCORES_MEANS);
/** The page clock of these pictures: the morning after the interview. HELP_TODAY is not changed. */
export const HELP_SCORES_TODAY = new Date('2026-03-04T09:00:00+02:00');
/** Zanele's interviews (GET /v1/candidates/{id}/interviews) the morning after: the booked interview, Done, both lines with feedback given. */
export const HELP_ZANELE_INTERVIEWS_DONE = {
  interviews: [{
    ...HELP_ZANELE_INTERVIEWS.after.interviews[0],
    status: 'COMPLETED',
    can: { reschedule: false, cancel: false, did_not_happen: false, mark_done: false, capture_feedback: false },
    panel: [
      { ...HELP_ZANELE_INTERVIEWS.after.interviews[0].panel[0], feedback: 'GIVEN', due_at: null, vote: { rating: SCORES_VOTES[0].rating, overall: scoresMean(Object.values(SCORES_VOTES[0].scores)), on_behalf_by_name: null } },
      { kind: 'GUEST', name: null, feedback: 'GIVEN', due_at: null, email: null, vote: { rating: SCORES_VOTES[1].rating, overall: scoresMean(Object.values(SCORES_VOTES[1].scores)), on_behalf_by_name: null } },
    ],
    votes: SCORES_VOTES.map((v) => ({ voterId: v.voter, rating: v.rating, weightedScore: null, interviewId: HELP_ZANELE_INTERVIEWS.after.interviews[0].id, submittedAt: v.at, submittedByTA: null, scores: v.scores, comment: null })),
  }],
  required: HELP_ZANELE_INTERVIEWS.after.required,
};
/** The panel scores (GET /v1/candidates/{id}/scores) a Recruiter gets, as lambda/submitVote/rec07.mjs sheet() works them out from the two votes. */
export const HELP_ZANELE_SCORES = {
  candidate_id: HELP_ZANELE_RECORD.id,
  final_score: SCORES_OVERALL,
  interviews: [{
    interview_id: HELP_ZANELE_INTERVIEWS.after.interviews[0].id,
    interview_type: HELP_ZANELE_INTERVIEWS.after.interviews[0].type,
    scheduled_at: HELP_ZANELE_INTERVIEWS.after.interviews[0].at,
    criteria: SCORES_CRITERIA.map((c, i) => ({ key: c.key, label: c.label, mean: SCORES_MEANS[i]! })),
    overall: SCORES_OVERALL,
    vote_count: SCORES_VOTES.length,
    pending_count: 0,
    split: false,
    consensus: 0.5,
    votes: SCORES_VOTES.map((v) => ({ voter_id: v.voter, scores: v.scores, rating: v.rating, comment: null, on_behalf: false, entered_by: null, submitted_at: v.at })),
  }],
};

/**
 * NH-299 · Help pictures "Move a candidate". Pieter van Wyk opens Roles, opens the Shop assistant role's board (the role of the interview
 * pictures), moves Ayanda Mthembu from Applied to Screening with a reason, and records Lindiwe Cele as Not hired ("Not the right experience").
 * Made up (D-299.4). Reuses the exports above (Zanele, the role, HELP_PEOPLE's manager Ayesha Patel); nothing is copied.
 */
const MOVE_MANAGER = HELP_PEOPLE.find((p) => p.key === 'manager')!;
const MOVE_ROLE_ID = HELP_ZANELE_RECORD.role_id;
/** A list row (GET /v1/candidates, api/openapi.yaml CandidateRow) of the Shop assistant role, on track with no deadline and nothing waiting. */
const moveRow = (name: string, stage: 'APPLIED' | 'SCREENING' | 'INTERVIEW', entered: string, applied: string, source?: string) => ({
  id: personId(name),
  name,
  stage,
  stage_entered_at: entered,
  due_at: null,
  sla_status: 'ON_TRACK',
  role_id: MOVE_ROLE_ID,
  role_title: HELP_ZANELE_RECORD.role_title,
  level: HELP_ZANELE_RECORD.level,
  ...(source !== undefined ? { source } : {}),
  applied_at: applied,
  hiring_manager_id: personId(MOVE_MANAGER.name),
  mine: false,
  not_hired_pending: null,
  interviews_done: stage === 'INTERVIEW' ? HELP_ZANELE_INTERVIEWS.after.required.done : null,
  interviews_required: stage === 'INTERVIEW' ? HELP_ZANELE_INTERVIEWS.after.required.total : null,
  offer_sent: null,
});
const MOVE_ROWS = [
  moveRow('Ayanda Mthembu', 'APPLIED', '2026-02-27T09:00:00+02:00', '2026-02-27T09:00:00+02:00', 'Referral'),
  moveRow('Lindiwe Cele', 'SCREENING', '2026-02-27T09:00:00+02:00', '2026-02-24T09:00:00+02:00'),
  moveRow('Lwazi Ndlovu', 'APPLIED', '2026-03-01T09:00:00+02:00', '2026-03-01T09:00:00+02:00', 'LinkedIn'),
  moveRow(`${HELP_ZANELE_RECORD.firstName} ${HELP_ZANELE_RECORD.lastName}`, 'INTERVIEW', HELP_ZANELE_RECORD.stage_entered_at, HELP_ZANELE_RECORD.applied_at),
];
const MOVED = MOVE_ROWS[0];
const NOT_HIRED_ROW = MOVE_ROWS[1]!;
const MOVE_COUNTS = { all: MOVE_ROWS.length, mine: 0, overdue: 0, due_soon: 0, not_hired: 0 };
/** The Shop assistant role (GET /v1/roles?status=OPEN row and GET /v1/roles/{id}, api/openapi.yaml Role) with the name the pages show. */
export const HELP_SHOP_ROLE = {
  role_id: MOVE_ROLE_ID,
  job_title: HELP_ZANELE_RECORD.role_title,
  department: 'Shop',
  level: HELP_ZANELE_RECORD.level,
  hiring_manager_id: personId(MOVE_MANAGER.name),
  hiring_manager_name: MOVE_MANAGER.name,
  criteria: HELP_GUEST_LINK.answer.criteria,
  panel_size: HELP_ROLE_OPTIONS.panel_size_by_level.JUNIOR,
  status: 'OPEN',
  opened_at: '2026-02-16T09:00:00+02:00',
  opened_by: personId(SCHEDULE_HR.name),
  legacy: false,
  candidate_count: MOVE_COUNTS.all,
  overdue_count: MOVE_COUNTS.overdue,
  due_soon_count: MOVE_COUNTS.due_soon,
};
/** What Pieter chooses and types in the Move dialog, in the dialog's own words (W-299.1: the reason is made up; Iggie can change it here). */
export const HELP_MOVE_FORM = { candidate: MOVED!.name, to: 'Screening', reason: 'Two years of shop experience. Ready for a phone call.' } as const;
/** The move (PUT /v1/candidates/{id}/stage): the body the board sends and the server's answer (move-candidate.mjs). */
export const HELP_MOVE = {
  candidateId: MOVED!.id,
  body: { to: 'SCREENING', reason: HELP_MOVE_FORM.reason },
  answer: { candidateId: MOVED!.id, from: 'APPLIED', to: 'SCREENING', at: '2026-03-02T07:00:00.000Z' },
} as const;
/** What Pieter chooses in the Not hired dialog: one of the eight approved reasons, in the dialog's words. */
export const HELP_NOT_HIRED_FORM = { candidate: NOT_HIRED_ROW.name, reason: 'Not the right experience' } as const;
/** The Not hired (POST /v1/candidates/{id}/not-hired): the body the dialog sends and the server's final answer (record-not-hired.mjs, no second confirmation). */
export const HELP_NOT_HIRED = {
  candidateId: NOT_HIRED_ROW.id,
  body: { reason: 'NOT_RIGHT_EXPERIENCE' },
  answer: { candidateId: NOT_HIRED_ROW.id, stage: 'NOT_HIRED' },
} as const;
/** The board's list (GET /v1/candidates?role_id=…&limit=100) before the Not hired, and after it (Ayanda at Screening, Lindiwe gone), in the server's order. */
export const HELP_SHOP_CANDIDATES = {
  before: { candidates: MOVE_ROWS, counts: MOVE_COUNTS },
  after: {
    candidates: MOVE_ROWS.filter((r) => r.id !== HELP_NOT_HIRED.candidateId).map((r) => (r.id === HELP_MOVE.candidateId ? { ...r, stage: HELP_MOVE.answer.to, stage_entered_at: HELP_MOVE.answer.at } : r)),
    counts: { ...MOVE_COUNTS, all: MOVE_COUNTS.all - 1, not_hired: MOVE_COUNTS.not_hired + 1 },
  },
};

/**
 * NH-358 · Help pictures "A guest gives feedback". The guest of the guest-link pictures (HELP_GUEST_LINK) opens the same link once the
 * Behavioral interview has started and gives the feedback the panel scores pictures read (the guest's vote in HELP_ZANELE_SCORES): the four
 * scores, Strong yes, and no notes. Made up. Reuses the exports above; nothing is copied.
 */
const GUEST_VOTE = SCORES_VOTES.find((v) => v.voter === SCORES_GUEST_VOTER)!;
export const HELP_GUEST_FEEDBACK = {
  token: HELP_GUEST_LINK.token,
  /** The page clock: the time the guest's vote was saved. */
  at: GUEST_VOTE.at,
  /** The link read (GET /v1/scoring-links/{token}) once the interview has started. */
  answer: { ...HELP_GUEST_LINK.answer, open: true },
  /** What the guest chooses, in the page's own words: each criterion's score, and the Decision. */
  form: { scores: SCORES_CRITERIA.map((c) => ({ label: c.label, value: GUEST_VOTE.scores[c.key]! })), decision: 'Strong yes' },
  /** The vote (POST /v1/scoring-links/{token}): the body the page sends and the server's answer (submitVoteByToken rec07.mjs vote()). */
  body: { scores: GUEST_VOTE.scores, rating: GUEST_VOTE.rating },
  saved: { saved: true },
} as const;

/**
 * NH-301 step C · Help pictures "The hiring manager's page". Ayesha Patel, Sunbird Bakery's head baker and the Shop assistant role's hiring
 * manager, signs in with nothing but the manager group, right after Zanele Khumalo's Behavioral interview (the one the schedule pictures
 * booked, with her on the panel) and before she gives her feedback. She reads My tasks, My candidates and Decisions. Made up. Reuses the
 * exports above (Ayesha, the role, the board after the move and the Not hired, the booked interview); nothing is copied.
 */
const MANAGER = HELP_PEOPLE.find((p) => p.key === 'manager')!;
const MANAGER_BOOKED = HELP_ZANELE_INTERVIEWS.after.interviews[0];
const MANAGER_ROWS = HELP_SHOP_CANDIDATES.after.candidates.map((r) => ({ ...r, mine: true }));
const MANAGER_COUNTS = { ...HELP_SHOP_CANDIDATES.after.counts, mine: MANAGER_ROWS.length };
/** The hiring manager's fake sign-in: the manager group only, and the modules Sunbird Bakery has. */
export const HELP_MANAGER = {
  email: MANAGER.email,
  givenName: MANAGER.name.split(' ')[0]!,
  familyName: MANAGER.name.split(' ').slice(1).join(' '),
  groups: ['manager'],
  password: 'Seeded-Rye-Crust-6',
  modules: HELP_RECRUITER.modules,
} as const;
/** The page clock: the end of the booked interview (its start plus its length). */
export const HELP_MANAGER_TODAY = new Date(Date.parse(MANAGER_BOOKED.at) + MANAGER_BOOKED.length_minutes * 60_000);
/** What she owes (GET /v1/feedback-due, lambda/submitVote/feedback-due.mjs): her feedback on the booked interview, due 48 hours after its start. */
export const HELP_MANAGER_TASKS = {
  items: [{
    kind: 'INTERVIEW_FEEDBACK',
    interview_id: MANAGER_BOOKED.id,
    candidate_first: HELP_ZANELE_RECORD.firstName,
    candidate_last: HELP_ZANELE_RECORD.lastName,
    role_title: HELP_ZANELE_RECORD.role_title,
    type: MANAGER_BOOKED.type,
    at: MANAGER_BOOKED.at,
    due_at: new Date(Date.parse(MANAGER_BOOKED.at) + 48 * 3_600_000).toISOString(),
  }],
  more: false,
};
/** Her candidates (GET /v1/candidates?mine=true&limit=100, candidate-list.mjs as a manager reads it): the Shop assistant board after the move and the Not hired. */
export const HELP_MANAGER_CANDIDATES = { candidates: MANAGER_ROWS, counts: MANAGER_COUNTS };
/** Her decisions (GET /v1/candidates?mine=true&awaiting_decision=true&limit=100): nobody, as a junior still needs a Phone screen (rule A1). */
export const HELP_MANAGER_DECISIONS = { candidates: [], counts: MANAGER_COUNTS };
/** NH-346: the manager's own flags (GET /v1/intelligence/tiles): none, so the pictures stay as they are. */
export const HELP_MANAGER_TILES = { tiles: [], total: 0 };

/**
 * NH-311 step B · Help pictures "Decide on a candidate". The morning of the panel scores pictures (HELP_SCORES_TODAY), Zanele Khumalo has
 * also had her Phone screen (D-311.10: a junior needs one), with Ayesha Patel, the panel person the schedule chose, who gave feedback, so it
 * is Done. Pieter van Wyk presses Decide, picks Move to Offer, and the Move dialog opens with Offer chosen. Nothing is saved. Made up.
 * Reuses the exports above (the Done Behavioral interview and its scores, Zanele's record); nothing is copied.
 */
const DECIDE_BEHAVIORAL = HELP_ZANELE_INTERVIEWS_DONE.interviews[0]!;
const DECIDE_PHONE_ID = 'sunbird-zanele-phone-screen';
const DECIDE_PHONE_VOTE = { voter: SCORES_CHOSEN_ID, rating: 'YES', scores: scoresOf([4, 4, 4, 4]), at: '2026-03-02T12:00:00.000Z' } as const;
const DECIDE_PHONE_MEANS = SCORES_CRITERIA.map((c) => DECIDE_PHONE_VOTE.scores[c.key]!);
const DECIDE_PHONE_OVERALL = scoresMean(DECIDE_PHONE_MEANS);
/** The Phone screen (done the afternoon before the Behavioral interview), Done once Ayesha gave feedback: her line only, no guest. */
const DECIDE_PHONE = {
  ...DECIDE_BEHAVIORAL,
  id: DECIDE_PHONE_ID,
  type: 'PHONE_SCREEN',
  at: '2026-03-02T13:00:00+02:00',
  panel: [{ ...DECIDE_BEHAVIORAL.panel[0]!, vote: { rating: DECIDE_PHONE_VOTE.rating, overall: DECIDE_PHONE_OVERALL, on_behalf_by_name: null } }],
  votes: [{ voterId: DECIDE_PHONE_VOTE.voter, rating: DECIDE_PHONE_VOTE.rating, weightedScore: null, interviewId: DECIDE_PHONE_ID, submittedAt: DECIDE_PHONE_VOTE.at, submittedByTA: null, scores: DECIDE_PHONE_VOTE.scores, comment: null }],
};
/** Zanele's record (GET /v1/candidates/{id}) once her required Phone screen is Done: the next step is Offer, nothing in the way. */
export const HELP_ZANELE_RECORD_DECIDE = { ...HELP_ZANELE_RECORD, next_step: { from: 'INTERVIEW', to: 'OFFER', blocker: null } };
/** Zanele's interviews (GET /v1/candidates/{id}/interviews), in the server's order (oldest first): the Phone screen, then the Behavioral one. */
export const HELP_ZANELE_INTERVIEWS_DECIDE = {
  interviews: [DECIDE_PHONE, DECIDE_BEHAVIORAL],
  required: { done: 1, total: 1 },
};
/** The panel scores (GET /v1/candidates/{id}/scores) for both Done interviews, oldest first, as lambda/submitVote/rec07.mjs sheet() works them out. */
export const HELP_ZANELE_SCORES_DECIDE = {
  ...HELP_ZANELE_SCORES,
  final_score: scoresMean([DECIDE_PHONE_OVERALL, ...HELP_ZANELE_SCORES.interviews.map((i) => i.overall)]),
  interviews: [
    {
      interview_id: DECIDE_PHONE.id,
      interview_type: DECIDE_PHONE.type,
      scheduled_at: DECIDE_PHONE.at,
      criteria: SCORES_CRITERIA.map((c, i) => ({ key: c.key, label: c.label, mean: DECIDE_PHONE_MEANS[i]! })),
      overall: DECIDE_PHONE_OVERALL,
      vote_count: 1,
      pending_count: 0,
      split: false,
      consensus: 1,
      votes: [{ voter_id: DECIDE_PHONE_VOTE.voter, scores: DECIDE_PHONE_VOTE.scores, rating: DECIDE_PHONE_VOTE.rating, comment: null, on_behalf: false, entered_by: null, submitted_at: DECIDE_PHONE_VOTE.at }],
    },
    ...HELP_ZANELE_SCORES.interviews,
  ],
};

/**
 * NH-377 · Help pictures for the employee record (HR's People, a record, Change job, a change request; an employee's My details and
 * Change bank account). One morning, 2 March 2026 (HELP_TODAY): Pieter van Wyk finds Johan Botha and promotes him, approves Sipho Mokoena's
 * bank account change and declines Lerato Nkosi's legal name change; Sipho reads My details and sends the bank change. Every answer is the
 * server's own form (lambda/peopleList, personGet, personChangeJob, getMyDetails, myRequestProofLink, myRequests, personRequestsRead,
 * personRequestDecide). Made up: start dates, managers, mobile numbers, bank names and digits, the decline reason, file names, ids.
 */
const RECORD_HR = HELP_PEOPLE.find((p) => p.key === 'hr')!;
const RECORD_STAFF = ['employee3', 'admin', 'new', 'employee', 'employee2', 'manager', 'hr'].map((k) => HELP_PEOPLE.find((p) => p.key === k)!);
const recordName = (name: string) => { const [first = '', ...rest] = name.split(' '); return { first, last: rest.join(' ') }; };
const recordId = (name: string) => `sunbird-${name.toLowerCase().replace(/ /g, '-')}`;
const RECORD_DAY = '2026-03-02';
const RECORD_AT = `${RECORD_DAY}T07:00:00.000Z`;
const RECORD_SENT_AT = `${RECORD_DAY}T06:30:00.000Z`;
const RECORD_STARTS: Record<string, string> = { admin: '2019-03-01', hr: '2021-05-03', manager: '2020-08-03', employee2: '2025-09-01', employee3: '2024-06-03' };
const RECORD_MANAGER: Record<string, string | null> = { admin: null, hr: 'admin', manager: 'admin', employee: 'manager', employee2: 'admin', employee3: 'admin', new: 'manager' };
const recordStaff = (key: string) => {
  const p = HELP_PEOPLE.find((x) => x.key === key)!;
  const onboard = HELP_NEW_EMPLOYEES.find((e) => e.email === p.email);
  // The head baker works in the bakery, as the bakers she manages do.
  const team = key === 'manager' ? HELP_NEW_EMPLOYEES.find((e) => e.email === HELP_PEOPLE.find((x) => x.key === 'employee')!.email) : undefined;
  const manager = RECORD_MANAGER[key] ? HELP_PEOPLE.find((x) => x.key === RECORD_MANAGER[key])!.name : null;
  return {
    person_id: recordId(p.name), ...recordName(p.name), job_title: p.title.replace(' (starting soon)', ''), department: (onboard ?? team)?.department ?? null, manager_name: manager,
    status: key === 'new' ? 'NEW' : 'ACTIVE', start_date: RECORD_STARTS[key] ?? onboard!.planned_start_date, email: p.email, phone: null,
  };
};
const listRow = (key: string) => {
  const s = recordStaff(key);
  return { person_id: s.person_id, first_name: s.first, last_name: s.last, preferred_name: null, job_title: s.job_title, department: s.department, manager_name: s.manager_name, status: s.status, start_date: s.start_date };
};
const RECORD_LIST = RECORD_STAFF.map((p) => listRow(p.key));
const noneHidden = { held: false, last4: null };
/** The record (GET /v1/people/{id}) of one of the story's people, as lambda/personGet answers it. */
const recordOf = (key: string, o: { hidden?: Record<string, unknown>; employee_id?: string | null; jobs?: unknown[]; title?: string; version?: number; open?: unknown[]; changes?: unknown[] } = {}) => {
  const s = recordStaff(key);
  const line = { effective_from: s.start_date, effective_to: null, job_title: s.job_title, department: s.department, manager_name: s.manager_name, location: HELP_COMPANY.city, work_type: 'Full time', reason: 'Hire', when: 'current' };
  return {
    person: {
      person_id: s.person_id, employee_id: o.employee_id ?? null, first_name: s.first, last_name: s.last, preferred_name: null, status: s.status, start_date: s.start_date,
      job_title: o.title ?? s.job_title, department: s.department, manager_name: s.manager_name, location: HELP_COMPANY.city, work_type: 'Full time', staff_number: null,
      work_email: s.email, phone: s.phone, personal_email: null, address: null, date_of_birth: null, version: o.version ?? 3,
    },
    emergency_contacts: [],
    employment: { start_date: s.start_date, end_date: null, source: 'hr', leave_reason: null },
    employments: 1,
    jobs: o.jobs ?? [line],
    hidden: { id_number: noneHidden, tax_number: noneHidden, bank_account: noneHidden, salary: { held: false, currency: null }, ...(o.hidden ?? {}) },
    open_requests: o.open ?? [],
    recent_changes: o.changes ?? [],
    shows: [],
    capped: false,
  };
};

/** Pieter's sign-in for these pictures: HR, no Recruiter tick (the company has onboarding only). */
export const HELP_RECORD_HR = { email: HELP_RECRUITER.email, givenName: HELP_RECRUITER.givenName, familyName: HELP_RECRUITER.familyName, groups: ['hr_staff'], password: HELP_RECRUITER.password };
/** Sipho's sign-in (an employee). The password is made up. */
export const HELP_RECORD_EMPLOYEE = (() => {
  const p = HELP_PEOPLE.find((x) => x.key === 'employee')!;
  const n = recordName(p.name);
  return { email: p.email, givenName: n.first, familyName: n.last, groups: ['employee'], password: 'Warm-Rye-Crumb-8' };
})();
/** People as it opens (GET /v1/people): everyone but Left, by last name; Thandi starts within 30 days. */
export const HELP_PEOPLE_LIST = {
  people: [...RECORD_LIST].sort((a, b) => a.last_name.toLowerCase().localeCompare(b.last_name.toLowerCase(), 'en')),
  total: RECORD_LIST.length, page: 1, page_size: 50,
  departments: [...new Set(RECORD_LIST.map((p) => p.department).filter((d): d is string => !!d))].sort(),
  counts: { people: RECORD_LIST.length, starting_soon: RECORD_LIST.filter((p) => p.status === 'NEW').length },
  capped: false,
};

/** Johan's record before and after the change: ID and bank account held (last four only), pay held, his onboarding documents (HELP_JOHAN_DETAIL). */
const JOHAN_KEY = 'employee3';
const JOHAN_BANK_LAST4 = '7001';
const JOHAN_HIDDEN = { id_number: { held: true, last4: HELP_MADE_UP_ID_NUMBERS.johan.slice(-4) }, bank_account: { held: true, last4: JOHAN_BANK_LAST4 }, salary: { held: true, currency: HELP_COMPANY.currency } };
const JOHAN_BEFORE = recordOf(JOHAN_KEY, { hidden: JOHAN_HIDDEN, employee_id: HELP_JOHAN_DETAIL.employee.employee_id });
const JOHAN_FORM = { job_title: 'Senior delivery driver', reason: 'Promotion' } as const;
const JOHAN_HIRED = JOHAN_BEFORE.jobs[0] as Record<string, unknown>;
export const HELP_JOHAN_JOB_CHANGE = {
  form: JOHAN_FORM,
  body: { expected_version: JOHAN_BEFORE.person.version, effective_from: RECORD_DAY, reason: JOHAN_FORM.reason, job: { job_title: JOHAN_FORM.job_title } },
  answer: { version: JOHAN_BEFORE.person.version + 1, effective_from: RECORD_DAY, current: true },
};
export const HELP_JOHAN_RECORD = {
  before: JOHAN_BEFORE,
  after: recordOf(JOHAN_KEY, {
    hidden: JOHAN_HIDDEN, employee_id: HELP_JOHAN_DETAIL.employee.employee_id, title: JOHAN_FORM.job_title, version: HELP_JOHAN_JOB_CHANGE.answer.version,
    jobs: [
      { ...JOHAN_HIRED, effective_from: RECORD_DAY, job_title: JOHAN_FORM.job_title, reason: JOHAN_FORM.reason },
      { ...JOHAN_HIRED, effective_to: '2026-03-01', when: 'past' },
    ],
    changes: [{ field: 'job_title', at: RECORD_AT, by: RECORD_HR.name }],
  }),
};

/** Sipho's bank account change: his current account and the new one he types (made up, never a real account). */
const SIPHO_KEY = 'employee';
const SIPHO_OLD_LAST4 = '7731';
export const HELP_BANK_FORM = { bank: 'Standard Bank', account_number: '137 246', type: 'Savings', file: { name: 'sipho-bank-letter.pdf', mimeType: 'application/pdf' } } as const;
const SIPHO_NEW_LAST4 = HELP_BANK_FORM.account_number.replace(/\D/g, '').slice(-4);
const SIPHO_REQUEST = 'req_019cad3d-4640-7377-8a00-5c1b0e3f9a01';
const SIPHO_PROOF = 'prf_sunbirdsiphobankletteraaaa';
const SIPHO_MINE = { request_id: SIPHO_REQUEST, request_type: 'bank_account', status: 'waiting', created_at: RECORD_SENT_AT, decided_at: null, effective_from: null, reason: null, file_name: HELP_BANK_FORM.file.name, asked_last4: SIPHO_NEW_LAST4 };
export const HELP_BANK_SEND = {
  proofLink: {
    body: { request_type: 'bank_account', fileName: HELP_BANK_FORM.file.name, contentType: HELP_BANK_FORM.file.mimeType },
    answer: { url: `https://${HELP_UPLOAD_HOST}/person-requests/sunbird-bakery/${recordId(HELP_PEOPLE.find((x) => x.key === SIPHO_KEY)!.name)}/${SIPHO_PROOF}?X-Amz-Expires=900&X-Amz-Signature=help-pictures-made-up`, proof_id: SIPHO_PROOF, expiresIn: 900, headers: { 'Content-Type': HELP_BANK_FORM.file.mimeType, 'x-amz-tagging': 'proof=unused' } },
  },
  create: {
    body: { request_type: 'bank_account', value: { bank: HELP_BANK_FORM.bank, account_number: HELP_BANK_FORM.account_number, type: HELP_BANK_FORM.type }, proof_id: SIPHO_PROOF, file_name: HELP_BANK_FORM.file.name },
    answer: SIPHO_MINE,
  },
};
/** Sipho's own reads (GET /v1/me/details, /v1/me/documents, /v1/me/requests before and after he sends the change). */
export const HELP_SIPHO_ME = (() => {
  const s = recordStaff(SIPHO_KEY);
  return {
    details: {
      me: { first_name: s.first, last_name: s.last, preferred_name: null, status: s.status, start_date: s.start_date, job_title: s.job_title, department: s.department, manager_name: s.manager_name, signin_email: s.email, phone: s.phone, personal_email: null, address: null, date_of_birth: null, version: 3 },
      emergency_contacts: [],
      job: { job_title: s.job_title, since: s.start_date },
      hidden: { id_number: noneHidden, tax_number: noneHidden, bank_account: { held: true, last4: SIPHO_OLD_LAST4 }, salary: { held: false, currency: null } },
      capped: false,
    },
    documents: helpThandiDocuments('start'),
    start: (() => {
      const row = HELP_NEW_EMPLOYEES.find((e) => e.employee_id === recordId(HELP_PEOPLE.find((x) => x.key === SIPHO_KEY)!.name))!;
      return { firstName: row.first_name, company: HELP_COMPANY.name, department: row.department, startDate: row.planned_start_date, documentsDue: '2026-02-09', step: HELP_NEW_EMPLOYEE_STEPS[row.employee_id], consent: null };
    })(),
    requests: { before: { requests: [] }, after: { requests: [SIPHO_MINE] } },
  };
})();
const NO_CHECKS = { same_account: { result: 'none', people: [], more: 0 }, status: { result: 'none', status: null }, recent: { result: 'none', requests: [] }, year: { result: 'none', request_id: null, at: null } };
const hrRequest = (key: string, r: Record<string, unknown>, version: number) => ({ request: { decided_at: null, decided_by_name: null, reason: null, effective_from: null, own: false, ...r, person_name: HELP_PEOPLE.find((x) => x.key === key)!.name }, person: { status: 'ACTIVE', version } });
/** Sipho's record with the waiting request, and the request as HR reads it, the Approve body and the decided request. */
export const HELP_SIPHO_RECORD = recordOf(SIPHO_KEY, { hidden: { bank_account: { held: true, last4: SIPHO_OLD_LAST4 } }, open: [{ request_id: SIPHO_REQUEST, request_type: 'bank_account', created_at: RECORD_SENT_AT }] });
const SIPHO_READ = { request_id: SIPHO_REQUEST, request_type: 'bank_account', created_at: RECORD_SENT_AT, file_name: HELP_BANK_FORM.file.name, asked: { last4: SIPHO_NEW_LAST4 } };
export const HELP_SIPHO_BANK_REQUEST = {
  waiting: hrRequest(SIPHO_KEY, { ...SIPHO_READ, status: 'waiting', now: { held: true, last4: SIPHO_OLD_LAST4 }, checks: { ...NO_CHECKS, kept_at: null } }, 3),
  body: { decision: 'approve', version: 3 },
  approved: hrRequest(SIPHO_KEY, { ...SIPHO_READ, status: 'approved', now: { held: true, last4: SIPHO_NEW_LAST4 }, decided_at: RECORD_AT, decided_by_name: RECORD_HR.name, effective_from: RECORD_DAY, checks: { ...NO_CHECKS, kept_at: RECORD_AT } }, 4),
};
/** Lerato's waiting legal name change (sent the afternoon before), the Decline body with the made-up reason, and the declined request. */
const LERATO_KEY = 'employee2';
const LERATO_REQUEST = 'req_019ca9c5-3680-7377-8a00-5c1b0e3f9a02';
const LERATO_SENT_AT = '2026-03-01T14:20:00.000Z';
const LERATO_NOW = recordName(HELP_PEOPLE.find((x) => x.key === LERATO_KEY)!.name);
const LERATO_READ = { request_id: LERATO_REQUEST, request_type: 'legal_name', created_at: LERATO_SENT_AT, file_name: 'marriage-certificate.pdf', now: { first_name: LERATO_NOW.first, last_name: LERATO_NOW.last }, asked: { first_name: LERATO_NOW.first, last_name: 'Khoza' }, checks: null };
const LERATO_REASON = 'The name on the certificate cannot be read. Please send a clearer copy.';
export const HELP_LERATO_RECORD = recordOf(LERATO_KEY, { open: [{ request_id: LERATO_REQUEST, request_type: 'legal_name', created_at: LERATO_SENT_AT }] });
export const HELP_LERATO_NAME_REQUEST = {
  waiting: hrRequest(LERATO_KEY, { ...LERATO_READ, status: 'waiting' }, 3),
  reason: LERATO_REASON,
  body: { decision: 'decline', reason: LERATO_REASON, version: 3 },
  declined: hrRequest(LERATO_KEY, { ...LERATO_READ, status: 'declined', decided_at: RECORD_AT, decided_by_name: RECORD_HR.name, reason: LERATO_REASON }, 3),
};
/** HR's frame reads the waiting requests once (GET /v1/people/requests): Lerato's, then Sipho's, oldest first. */
export const HELP_WAITING_REQUESTS = {
  requests: [
    { person_id: HELP_LERATO_RECORD.person.person_id, request_id: LERATO_REQUEST, request_type: 'legal_name', display_name: HELP_LERATO_NAME_REQUEST.waiting.request.person_name, created_at: LERATO_SENT_AT },
    { person_id: HELP_SIPHO_RECORD.person.person_id, request_id: SIPHO_REQUEST, request_type: 'bank_account', display_name: HELP_SIPHO_BANK_REQUEST.waiting.request.person_name, created_at: RECORD_SENT_AT },
  ],
  next: null,
};
