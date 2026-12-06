// REC-09.10: the two approved draft email subjects (Iggie, 5 Dec) and the function that fills them.
export const DRAFT_SUBJECTS = {
  candidate_check_in: 'Your application at {company}',
  offer_follow_up: 'Your offer for {role} at {company}',
};
export function subjectOf(kind, { company, role } = {}) {
  const text = DRAFT_SUBJECTS[kind];
  if (!text) return '';
  const values = { company: company ?? '', role: role ?? '' };
  return text.replace(/\{(company|role)\}/g, (_m, k) => values[k]).replace(/\s+/g, ' ').trim().slice(0, 200);
}
