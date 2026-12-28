/** INT-UI-01: the one table of interview words (M-5). The hygiene job's check fails on a row with null or empty words. */
export const INTERVIEW_WORDS = {
  status: { COMPLETED: 'Done', CANCELLED: 'Cancelled', DID_NOT_HAPPEN: 'Did not happen' } as Record<string, string | null>,
  types: { PHONE_SCREEN: 'Phone screen', TECHNICAL: 'Technical', BEHAVIORAL: 'Behavioral', CULTURE_FIT: 'Culture fit', FINAL: 'Final' } as Record<string, string | null>,
  reasons: {
    CANCELLED: { CANDIDATE_ASKED: 'Candidate asked', PANEL_NOT_AVAILABLE: 'Panel not available', CANDIDATE_WITHDREW: 'Candidate withdrew', OTHER: 'Other' },
    DID_NOT_HAPPEN: { CANDIDATE_DID_NOT_COME: 'Candidate did not come', INTERVIEWER_DID_NOT_COME: 'Interviewer did not come', OTHER: 'Other' },
    COMPLETED: { FEEDBACK_GIVEN_ANOTHER_WAY: 'Feedback was given another way', PANEL_MEMBER_CANNOT_GIVE_FEEDBACK: 'Someone on the panel cannot give feedback', OTHER: 'Other' },
  } as Record<string, Record<string, string | null>>,
  ratings: { STRONG_YES: 'Strong yes', YES: 'Yes', NO: 'No', STRONG_NO: 'Strong no' } as Record<string, string | null>,
  lines: {
    noFeedback: 'No feedback', guest: 'Guest', noteLabel: 'Note for the candidate', inPerson: 'In person', online: 'Online',
    failed: 'Interviews could not be loaded.', tryAgain: 'Try again', empty: 'No interviews yet.',
  } as Record<string, string | null>,
  /** Controls of later cards (not drawn while their flags are off). */
  controls: {
    schedule: 'Schedule an interview', reschedule: 'Reschedule', cancel: 'Cancel interview', didNotHappen: 'Did not happen', markDone: 'Mark as done', capture: 'Capture feedback',
  } as Record<string, string | null>,
  /** INT-UI-02: the Schedule and Reschedule drawer (approved 25 Nov, W-N lines under rule 7a). */
  drawer: {
    type: 'Interview type', dateTime: 'Date and time', time: 'Time', length: 'Length', where: 'Where', inPerson: 'In person', online: 'Online',
    place: 'Place', link: 'Video link', panel: 'Panel', guest: 'Add a guest by email', note: 'Note for the candidate', reason: 'Reason for the change',
    cancel: 'Cancel', sast: 'Times are in South African time (SAST).',
    /** W-N13: a panel person with no name in any read (reschedule only). */
    nameNotSet: 'Name not set',
    guestHelp: 'They get an email with a link to give feedback once. It works from the start of the interview until 7 days after.',
    bookedServer: 'This interview type is already booked. Choose another type.',
    hasFeedback: 'Someone has already given feedback, so this interview can\'t be changed.',
    future: 'Choose a time in the future.', badLink: 'Enter a link that starts with https://',
    w5Line: 'Everyone invited gets an email with the new details and an updated calendar invite.',
    choicesFailed: 'Interview choices could not be loaded.', noPeople: 'No people to choose yet.',
    typeEmpty: 'Choose an interview type', dateEmpty: 'Choose a date', timeEmpty: 'Choose a time', lengthEmpty: 'Choose a length',
    whereEmpty: 'Choose in person or online', placeEmpty: 'Enter the place', panelEmpty: 'Choose at least one person',
    emailWrong: 'Enter an email address, like name@company.co.za', saveFail: 'Your change could not be saved. Try again.',
  } as Record<string, string | null>,
  /** INT-UI-05: the panel summary (W-8, S-7, kit words, W-N1 and W-N2 under rule 7a). */
  summary: {
    heading: 'Panel scores', split: 'Split panel', outOf: 'out of 5', criteria: 'Scores by criterion',
    failed: 'Panel scores could not be loaded.', loading: 'Loading the panel scores', tryAgain: 'Try again',
  } as Record<string, string | null>,
  /** INT-UI-07 step B: Batsi's summary of the notes (W-16, W-18; approved by Iggie 25 Nov 2026, used exactly). */
  batsi: {
    button: 'Summarise the notes with Batsi', heading: "Batsi's summary of the notes", failed: 'Batsi could not summarise the notes. Try again in a few minutes.',
  } as Record<string, string | null>,
  /** INT-UI-06: Decide (W-14, W-9d; approved 25 Nov; placements W-N6a and W-N6b under rule 7a). */
  decide: {
    button: 'Decide', title: 'Decide on {candidate}', move: 'Move to Offer', book: 'Book another interview', notHired: 'Not hired', cancel: 'Cancel',
    blocked: 'Every required interview must be done first.',
    required: '{done} of {total} required interviews done',
  } as Record<string, string | null>,
  /** INT-UI-03: the close dialogs and the menu ({type} is filled in by the page, lower-cased). */
  close: {
    cancelTitle: 'Cancel the {type} interview?', dnhTitle: 'Record that the {type} interview did not happen', doneTitle: 'Mark the {type} interview as done?',
    dnhLine: 'Nobody is emailed. You can book a {type} interview again afterwards.', cancelGuest: 'The guest\'s link stops working.',
    doneGuest: 'Anyone who has not given feedback will show "No feedback", and the guest\'s link stops working. This cannot be undone.',
    doneNoGuest: 'Anyone who has not given feedback will show "No feedback". This cannot be undone.',
    changed: 'This interview has changed, so this can\'t be saved.', reason: 'Reason', describe: 'Describe the reason', keep: 'Keep interview',
    save: 'Save', cancel: 'Cancel', menu: 'More actions for the {type} interview',
  } as Record<string, string | null>,
  /** NH-457: the Notes tab's history lines, by event kind (W-15, approved 25 Nov). All but INTERVIEW_DONE follow the person's name. */
  history: {
    INTERVIEW_BOOKED: 'booked the {type} interview.',
    INTERVIEW_RESCHEDULED: 'rescheduled the {type} interview.',
    INTERVIEW_CANCELLED: 'cancelled the {type} interview.',
    INTERVIEW_DID_NOT_HAPPEN: 'recorded that the {type} interview did not happen.',
    INTERVIEW_MARKED_DONE: 'marked the {type} interview as done.',
    INTERVIEW_DONE: 'The {type} interview is done. Everyone gave feedback.',
  } as Record<string, string | null>,
  historyReason: 'Reason: {reason}.',
};
/** NH-311: the Decide and Interviews tab line, filled in from the table's row. */
export const requiredLine = (r: { done: number; total: number }): string =>
  INTERVIEW_WORDS.decide['required']!.replace('{done}', String(r.done)).replace('{total}', String(r.total));
export const typeWords = (key: string | null | undefined): string | null => {
  if (typeof key !== 'string' || !key.trim()) return null;
  const known = INTERVIEW_WORDS.types[key];
  if (known) return known;
  const s = key.replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** INT-UI-02 lines with a part filled in. */
export const DRAWER_LINES = {
  /** W-N10. */
  panelMax: (n: number) => (n === 1 ? 'Choose up to 1 person' : `Choose up to ${n} people`),
  /** W-9a help. */
  booked: (words: string[]) => `${words.join(', ')}: already booked or done.`,
  /** W-3, "the guest" only when a guest address is typed. */
  invite: (first: string, guest: boolean) => (guest ? `The panel, the guest and ${first} each get an email with a calendar invite.` : `The panel and ${first} each get an email with a calendar invite.`),
  /** W-5 title (S-5: lower-cased inside the sentence). */
  rescheduleTitle: (type: string, asSaved = false) => `Reschedule the ${asSaved ? type : type.toLowerCase()} interview`,
  /** W-N12. */
  closedButton: (type: string) => `Schedule an interview, ${type}`,
  /** W-17. */
  length: (m: number) => { const h = Math.floor(m / 60), r = m % 60; if (!h) return `${r} minutes`; const hs = `${h} hour${h > 1 ? 's' : ''}`; return r ? `${hs} ${r} minutes` : hs; },
};

/** INT-UI-01 S-3: a person's own feedback line ("Yes · 4 out of 5"), used by the Interviews tab and the feedback page. */
export function feedbackLine(vote: { rating?: string | null; overall?: number | null } | null | undefined): string | null {
  if (!vote) return null;
  const r = vote.rating ? INTERVIEW_WORDS.ratings[vote.rating] ?? null : null;
  const o = typeof vote.overall === 'number' ? `${vote.overall} out of 5` : null;
  return r && o ? `${r} · ${o}` : r ?? o;
}
