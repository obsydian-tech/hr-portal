/**
 * REC-UI-04 step B (NH-230, lock acceptance-lock/rec-ui-04.1): the approved words of the Accepted drawer and the Hired block. Its own
 * file, with no imports, so the child lock rec-ui-04.5 (rec-ui-04.spec.ts AC-8) reads the three choices without loading any fake.
 * Spec: onboarding-cards/specs/REC-UI-04.md, "Wording (approved only)". No new sentence.
 */

export const AW = {
  /** Group E (17 Nov), kit order. Child lock rec-ui-04.5 reads this list (W.answers in the locked fake stays step A's). */
  answers: ['Accepted', 'Declined', 'Withdrawn'] as const,
  accepted: 'Accepted',
  recordAnswer: 'Record answer',
  startDate: 'Confirmed start date',
  signed: 'Signed offer',
  upload: 'Upload the signed copy',
  listTitle: 'When you confirm, three things happen at once',
  /** D-230B.3: filled with the offer's candidate_name. */
  moves: (name: string) => `${name} moves to Hired`,
  record: 'An employee record is created with the details already captured',
  onboarding: 'Onboarding opens and HR is told',
  cancel: 'Cancel',
  confirm: 'Confirm acceptance',
  /** W-04.8. */
  fileRule: 'Upload a PDF, JPEG or PNG up to 10 MB.',
  /** W-04.6 INVALID_SIGNED_KEY (also the failed-upload line, D-230B.6). */
  badCopy: 'The signed copy could not be checked. Upload it again.',
  rehire: (email: string) => `${email} already belongs to an employee. Check with HR before you record this acceptance.`,
  changed: 'This offer has changed. It now shows its latest state.',
  notFound: 'This offer could not be found.',
  generic: 'Your change could not be saved. Try again.',
  /** The Hired block (D-RUI-02.31). */
  blockTitle: 'Employee record created',
  blockLine: (name: string) => `Onboarding opened for ${name}.`,
  open: 'Open in Onboarding',
} as const;
/** Kit words this step does not build (C-12, G-9, D-RUI-04.1) and the HR line it leaves out (G-18). */
export const NOT_BUILT = [/Acceptance date/, /\(optional\)/, /\bmood\b/i, /notified/i] as const;

