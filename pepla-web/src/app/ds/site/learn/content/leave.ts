import type { LearnDemoText, LearnEnding, LearnTab, LearnTop } from '../learn.types';

/** The Leave page's top: the words of the kit's "Learn more top: Leave" (the hero card is the page's own). */
export const LEAVE_TOP: LearnTop = {
  crumb: [
    { label: 'Home', href: '/' },
    { label: 'Product', href: '#' },
    { label: 'Leave Management' },
  ],
  eyebrow: 'Leave Management',
  title: 'Every leave request',
  shine: 'approved and counted.',
  lead: 'Naleko People takes leave requests from a phone, counts working days, sends each request to the line manager, follows up when it waits, and updates the balance on the employee record.',
  chips: ['Leave types set to the BCEA', 'Requests from a phone', 'Balances update on approval'],
  rings: false,
};

/** The Leave page's ending: Ask Batsi, the trust strip, "Works together with" and the questions, as in the kit's "Learn more ending: Leave". */
export const LEAVE_ENDING: LearnEnding = {
  ask: {
    key: 'leave',
    title: 'Ask Batsi about leave.',
    lead: 'Answers come from the leave records. Every action Batsi suggests waits for a person.',
    questions: [
      {
        q: 'Who is off next week?',
        a: 'Two employees are off on 14 to 18 Dec.',
        rows: [
          ['John Doe · Annual leave', 'success', '14 to 18 Dec'],
          ['Employee 2 · Annual leave', 'success', '21 to 23 Dec'],
        ],
      },
      {
        q: 'Which requests are waiting?',
        a: 'One request is waiting for the line manager.',
        rows: [
          ['John Doe · Annual leave · 4 days', 'warning', 'Waiting 1 day'],
        ],
        ask: 'Send the line manager a reminder now?',
        button: 'Send reminder',
        done: 'Reminder sent at 09:12.',
        log: 'Approved by Jane Smith · logged',
      },
      {
        q: 'What is John Doe’s annual leave balance?',
        a: 'John Doe has 15 days of annual leave left.',
        rows: [
          ['Annual leave', 'success', '15 days'],
          ['Sick leave', 'success', '28 days'],
          ['Family responsibility', 'success', '3 days'],
        ],
      },
    ],
  },
  strip: {
    label: 'Trust',
    items: [
      { icon: 'check', text: 'A person approves every request' },
      { icon: 'file-text', text: 'Every decision logged' },
      { icon: 'lock', text: 'Built for POPIA' },
      { icon: 'map-pin', text: 'All data stays in South Africa' },
    ],
    link: { text: 'Security and POPIA', href: '/trust' },
  },
  related: [
    {
      icon: 'users',
      title: 'Employee Records',
      text: 'Leave balances are kept on the employee record.',
      href: '#',
    },
    {
      icon: 'rocket',
      title: 'Onboarding and Offboarding',
      text: 'Leave entitlement starts on the first day. Final leave is paid out at offboarding.',
      href: '/product/onboarding',
    },
    {
      icon: 'zap',
      title: 'Events and webhooks',
      text: 'leave.approved events reach payroll and the systems a company already uses.',
      href: '#',
    },
  ],
  faq: {
    lead: 'Leave types, entitlements and approvers are set during the onboarding call. Every company gets one before modules are switched on.',
    link: { text: 'Book a demo', href: '#demo' },
    items: [
      {
        q: 'Which leave types follow the BCEA?',
        a: 'Annual, sick, family responsibility and maternity leave start with the BCEA rules. Companies can add their own leave types in settings.',
      },
      {
        q: 'Are public holidays counted as leave days?',
        a: 'No. Weekends and South African public holidays are left out when working days are counted.',
      },
      {
        q: 'Who approves a request?',
        a: 'The employee’s line manager. A request that waits gets a reminder from Batsi. Batsi never approves a request.',
      },
      {
        q: 'Can employees request leave from a phone?',
        a: 'Yes. The request form works on a phone, and the balance is shown before the request is sent.',
      },
      {
        q: 'How is sick leave counted?',
        a: 'Over the 36-month sick leave cycle set by the BCEA. The remaining days show on the employee record.',
      },
      {
        q: 'Where is leave data kept?',
        a: 'On the employee record, with every change logged. All data stays in South Africa.',
      },
    ],
  },
};

/** The words beside each of the Leave page's four demos, from the kit's "Leave page". */
export const LEAVE_DEMOS: Record<'types' | 'req' | 'appr' | 'bal', LearnDemoText> = {
  types: {
    eyebrow: 'Leave types',
    title: 'Leave types set to the BCEA.',
    lead: 'Annual, sick, family responsibility and maternity leave start with the rules of the Basic Conditions of Employment Act. Companies add their own leave types in settings.',
    points: [
      { text: 'Annual, sick, family responsibility and maternity leave' },
      { text: 'Sick leave tracked over a 36-month cycle' },
      { text: 'Company leave types added in settings' },
      { text: 'Entitlement set per employee type' },
      { text: 'Every change to a leave type logged' },
    ],
  },
  req: {
    eyebrow: 'Requests',
    title: 'Employees request leave from a phone.',
    lead: 'An employee picks the leave type and the dates. Naleko People counts the working days, leaves out weekends and public holidays, and sends the request to the line manager.',
    points: [
      { text: 'Request made from a phone in a few taps' },
      { text: 'Working days counted automatically' },
      { text: 'Weekends and public holidays left out' },
      { text: 'Balance shown before the request is sent' },
      { text: 'Request goes to the line manager' },
    ],
  },
  appr: {
    eyebrow: 'Approvals',
    title: 'The line manager approves. Batsi follows up.',
    lead: 'Each request goes to the line manager with the dates, the working days and who else is off. A request left waiting gets a reminder from Batsi. Approving or declining takes one tap.',
    points: [
      { text: 'Request sent to the line manager' },
      { text: 'Dates, working days and team overlap shown' },
      { text: 'Reminder sent when a request waits', batsi: true },
      { text: 'Decline recorded with a reason' },
      { text: 'Every decision logged with who made it' },
    ],
  },
  bal: {
    eyebrow: 'Balances and calendar',
    title: 'Balances update on approval. The calendar shows who is off.',
    lead: 'When a request is approved, the days come off the balance on the employee record and appear on the team calendar. Sick leave is counted over the 36-month cycle.',
    points: [
      { text: 'Balance updated the moment a request is approved' },
      { text: 'Team calendar with public holidays marked' },
      { text: 'Sick leave tracked over 36 months' },
      { text: 'Balances kept on the employee record' },
    ],
  },
};

/** The Leave page's sub-menu: the four demos and the questions. */
export const LEAVE_TABS: readonly LearnTab[] = [
  { id: 'types', label: 'Leave types' },
  { id: 'requests', label: 'Requests' },
  { id: 'approvals', label: 'Approvals' },
  { id: 'balances', label: 'Balances and calendar' },
  { id: 'questions', label: 'Questions' },
];
