// REC-17: the rules the engine adds for a company whose locked rule version never held them, and the rule ids it ignores everywhere.
// Limits are settings, not numbers: a condition value of { setting: 'SLA_THRESHOLDS.<name>' } is read from the candidate's locked SLA_THRESHOLDS.
const OPEN = ['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER'];
const QUIET_CONDITIONS = [
  { signal: 'CANDIDATE_STAGE', operator: 'in', value: OPEN },
  { signal: 'DAYS_SINCE_HEARD_FROM', operator: 'greaterThanOrEqual', value: { setting: 'SLA_THRESHOLDS.quietAfterDays' } },
  { signal: 'LAST_HEARD_FROM_SOURCE', operator: 'in', value: ['APPLIED', 'OFFER_ANSWERED', 'INTERVIEW_DONE', 'HR_RECORDED'] },
  { signal: 'NEXT_INTERVIEW_IN_FUTURE', operator: 'equals', value: false },
];
const check = { type: 'DRAFT_CANDIDATE_MESSAGE', template: 'candidate_check_in', cooldown: 24 };
export const ADDED_RULES = [
  { id: 'RULE-QUIET-001', name: 'Gone quiet', enabled: true, severity: 'MEDIUM', targetRoles: ['HR_RECRUITMENT', 'HIRING_MANAGER'], conditions: QUIET_CONDITIONS, action: { ...check } },
  {
    id: 'RULE-QUIETSTRONG-001', name: 'Strong candidate going quiet', enabled: true, severity: 'HIGH', targetRoles: ['HR_RECRUITMENT', 'HIRING_MANAGER'], supersedes: ['RULE-QUIET-001'],
    conditions: [...QUIET_CONDITIONS, { signal: 'FINAL_SCORE', operator: 'greaterThanOrEqual', value: { setting: 'SLA_THRESHOLDS.strongScoreAtLeast' } }], action: { ...check },
  },
];
export const RETIRED_RULE_IDS = ['RULE-DROP-001', 'RULE-COOLING-001', 'RULE-HIPO-001', 'RULE-FASTTRACK-001', 'RULE-RISK-001', 'RULE-EVAL-001'];
/** A locked rule list with the built-in copy of every added rule it lacks, and without any retired id. */
export function withAddedRules(rules = []) {
  const have = new Set(rules.map((r) => r.id));
  return [...rules.filter((r) => !RETIRED_RULE_IDS.includes(r.id)), ...ADDED_RULES.filter((r) => !have.has(r.id))];
}
