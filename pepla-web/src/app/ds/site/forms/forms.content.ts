/**
 * The words of the Get started and Book a demo pages, copied from the design system kit "Site form pages" (project/ui_kits/site-form.html),
 * minus the lines that say "free": Iggie's reworded lines are still owed, so those lines are left out until they arrive (SITE-15, NH-220).
 */
export type SiteFormKind = 'get-started' | 'book-a-demo';
/** What a form starts as: the kit's four pictures. */
export type SiteFormState = 'empty' | 'errors' | 'filled' | 'sent';

/** A control's key: the part of its id after the page's prefix (`gs` or `bd`). */
export type FieldKey = 'Name' | 'Role' | 'Email' | 'Co' | 'Size';

export interface TextField { type: 'text' | 'email'; key: FieldKey; name: string; label: string; autocomplete: string; error: string; help?: string }
export interface SelectField { type: 'select'; key: FieldKey; name: string; label: string; placeholder: string; options: readonly string[]; error: string }
export type FormField = TextField | SelectField;

/** One line of a sentence with links: plain words, or the words of a link. */
export type ConsentPart = string | { link: string };
/** The consent sentence: its words, with one link or two (`between` is the words between them). */
export interface ConsentLine { before: string; links: readonly string[]; between?: string; after: string }

export type FormBlock =
  | { block: 'row'; fields: readonly FormField[] }
  | { block: 'field'; field: FormField }
  | { block: 'chips'; legend: string; chips: readonly string[] }
  | { block: 'slots'; legend: string; note: string }
  | { block: 'note'; label: string };

export interface SiteFormPageContent {
  kind: SiteFormKind;
  /** The two letters that start every control id on this page (`gsName`, `bdName`). */
  prefix: 'gs' | 'bd';
  crumb: string;
  eyebrow: string;
  title: string;
  shine: string;
  lead: string;
  facts: readonly string[];
  form: {
    title: string;
    sub?: string;
    blocks: readonly FormBlock[];
    consent: ConsentLine;
    consentError: string;
    submit: string;
    fine?: string;
  };
  confirm: {
    title: string;
    /** The words before the typed email and after it. */
    leadBefore: string;
    leadAfter: string;
    /** The words before the picked day and time. */
    when: string;
    zone: string;
    steps?: ReadonlyArray<{ label: string; status: string; mark: 'done' | 'now' | 'next' }>;
    alts: ReadonlyArray<readonly ConsentPart[]>;
  };
  next: ReadonlyArray<{ title: string; text: string }>;
}

const NAME: TextField = { type: 'text', key: 'Name', name: 'Name', label: 'Full name', autocomplete: 'name', error: 'Enter a full name.' };
const COMPANY: TextField = { type: 'text', key: 'Co', name: 'Co', label: 'Company name', autocomplete: 'organization', error: 'Enter the company name.' };
const EMAIL: TextField = { type: 'email', key: 'Email', name: 'Email', label: 'Email', autocomplete: 'email', error: 'Enter an email address, such as name@example.com.', help: 'Any email address works, including Gmail and Outlook.' };
const ROLE: SelectField = { type: 'select', key: 'Role', name: 'Role', label: 'Role', placeholder: 'Choose a role', options: ['Administrator', 'HR manager', 'Director or owner', 'Other'], error: 'Choose a role.' };
const SIZE: SelectField = { type: 'select', key: 'Size', name: 'Size', label: 'Number of employees', placeholder: 'Choose a range', options: ['1 to 50', '51 to 200', '201 to 1,000', 'More than 1,000'], error: 'Choose a range.' };

export const GET_STARTED: SiteFormPageContent = {
  kind: 'get-started',
  prefix: 'gs',
  crumb: 'Get started',
  eyebrow: 'Get started',
  title: 'Create a company account',
  shine: 'in two minutes.',
  lead: 'Naleko switches on the modules after an onboarding call, and every company gets one. Any email address works, including Gmail and Outlook.',
  facts: ['Onboarding call with every company', 'Any email address'],
  form: {
    title: 'Create the company account',
    sub: 'The person who creates the account becomes the company’s Administrator.',
    blocks: [
      { block: 'row', fields: [NAME, ROLE] },
      { block: 'field', field: EMAIL },
      { block: 'row', fields: [COMPANY, SIZE] },
      { block: 'chips', legend: 'Modules of interest', chips: ['Onboarding and Offboarding', 'Recruitment', 'Leave Management', 'Compliance Management', 'Not sure yet'] },
      { block: 'slots', legend: 'Preferred time for the onboarding call', note: 'South African time (SAST). 30 minutes.' },
    ],
    consent: { before: 'I agree to the ', links: ['Terms of use', 'Privacy notice'], between: ' and to Naleko processing these details as set out in the ', after: '.' },
    consentError: 'Agree to continue.',
    submit: 'Create company account',
    fine: 'No modules are switched on until the onboarding call.',
  },
  confirm: {
    title: 'The company account is created.',
    leadBefore: 'A confirmation email goes to ',
    leadAfter: ' with the call invite attached.',
    when: 'Onboarding call: ',
    zone: 'South African time (SAST), 30 minutes',
    steps: [
      { label: 'Account created', status: 'Done', mark: 'done' },
      { label: 'Onboarding call', status: 'Booked', mark: 'now' },
      { label: 'Modules switched on', status: 'After the call', mark: 'next' },
    ],
    alts: [
      ['Until then, the Administrator can explore a sample company with John Doe and Jane Smith. No real employee data can be added yet.'],
      ['Not ready to create an account? ', { link: 'Book a demo' }, ' instead.'],
    ],
  },
  next: [
    { title: 'The account is created', text: 'The Administrator confirms the email address and signs in to a sample company.' },
    { title: 'The onboarding call', text: 'The Naleko team and the company agree the modules, the employee import and the templates.' },
    { title: 'Modules are switched on', text: 'The company is active, and the sidebar shows the modules switched on.' },
  ],
};

export const BOOK_A_DEMO: SiteFormPageContent = {
  kind: 'book-a-demo',
  prefix: 'bd',
  crumb: 'Book a demo',
  eyebrow: 'Book a demo',
  title: 'See Naleko People',
  shine: 'on a 30-minute call.',
  lead: 'A member of the Naleko team shows the modules a company is interested in, with sample data, and answers questions about Batsi, security and set-up. No account is needed.',
  facts: ['30 minutes', 'No account needed', 'Any email address'],
  form: {
    title: 'Choose a time for the demo',
    blocks: [
      { block: 'row', fields: [NAME, COMPANY] },
      { block: 'field', field: EMAIL },
      { block: 'chips', legend: 'What would you like to see?', chips: ['Onboarding and Offboarding', 'Recruitment', 'Leave Management', 'Compliance Management', 'Ask Batsi', 'API and MCP'] },
      { block: 'slots', legend: 'Preferred time', note: 'South African time (SAST). 30 minutes.' },
      { block: 'note', label: 'Anything else we should know' },
    ],
    consent: { before: 'I agree to Naleko contacting me about this demo, as set out in the ', links: ['Privacy notice'], after: '.' },
    consentError: 'Agree to continue.',
    submit: 'Book the demo',
  },
  confirm: {
    title: 'The demo is booked.',
    leadBefore: 'A confirmation email goes to ',
    leadAfter: ' with the call invite attached.',
    when: 'Demo: ',
    zone: 'South African time (SAST), 30 minutes',
    alts: [],
  },
  next: [
    { title: 'A time is booked', text: 'A confirmation email with a calendar invite arrives straight away.' },
    { title: 'The demo', text: 'The Naleko team shows the modules chosen, using sample data.' },
  ],
};

/** The kit's sample person, shown in the "filled in" and "sent" pictures. */
export const SAMPLE = {
  Name: 'Jane Smith', Role: 'HR manager', Email: 'jane.smith@example.com', Co: 'Example Company', Size: '51 to 200',
  chips: { 'get-started': [1, 3], 'book-a-demo': [1, 4] } as Record<SiteFormKind, readonly number[]>,
  /** The second day and the second time start picked, in every picture. */
  day: 1,
  time: 1,
};
/** The five times, as the kit shows them. */
export const SLOT_TIMES: readonly string[] = ['09:00', '10:00', '11:00', '14:00', '15:00'];
