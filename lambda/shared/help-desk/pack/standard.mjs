/** NH-460 (HD-03) step A: the standard topics and settings, as plain data (spec A.2). Every word here is on an approved screen. */
const TOPIC_NAMES = [
  ['leave', 'Leave and sick days'],
  ['pay', 'Pay and payslips'],
  ['hours', 'Working hours and overtime'],
  ['details', 'My details and documents'],
  ['benefits', 'Benefits'],
  ['letters', 'Letters and certificates'],
  ['contract', 'Contract and probation'],
  ['notice', 'Notice and leaving'],
  ['policies', 'Policies and conduct'],
  ['equipment', 'Equipment and IT'],
  ['other', 'Something else'],
];

const QUESTIONS = {
  letters: [
    { id: 'who_for', label: 'Who is the letter for?', kind: 'text', required: true },
    { id: 'needed_by', label: 'When do you need it?', kind: 'date', required: true },
  ],
};

/** Shown beside the topics, never stored in them, so no setting can turn it into an ordinary topic. */
export const PRIVATE_TOPIC = Object.freeze({ id: 'private', name: 'Something private' });

const VALUES = {
  TOPICS: () => ({
    topics: TOPIC_NAMES.map(([id, name]) => ({ id, name, shown: true, reply_days: null, answerers: [], extra_questions: QUESTIONS[id] ?? [] })),
  }),
  GROUPS: () => ({ groups: [] }),
  TIMES: () => ({ reply_days: 2, working_days: ['MON', 'TUE', 'WED', 'THU', 'FRI'], remind_day_before: true }),
  STAND_INS: () => ({ stand_ins: [] }),
  // The approved outside route names the CCMA, which is South African only.
  PRIVATE: (country) => ({ people: [], outside_route: country === 'ZA' }),
  PAGE: () => ({
    welcome: 'Find an answer, or send HR a question.',
    after_send: 'HR usually replies within {days} working days, so by {date}. We will email you when they do.',
  }),
  EMAILS: () => ({ received: true, replied: true, ask_back: true, closed: true }),
  KEEP: () => ({ closed_years: 3 }),
  OPEN: () => ({ open: false }),
};

/** A fresh copy each time, so a caller may change what it gets. */
export const standardValue = (type, country) => structuredClone(VALUES[type](country));
