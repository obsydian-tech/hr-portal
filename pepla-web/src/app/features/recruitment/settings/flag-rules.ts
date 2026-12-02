/**
 * What the Flags page (REC-UI-06 step B) knows about the rules the engine runs. These are copies of lambda/shared/flag-titles.mjs
 * (FLAG_TITLES) and lambda/shared/standard-rules.mjs (ADDED_RULES, RETIRED_RULE_IDS, withAddedRules): the app cannot import a Lambda
 * file. The acceptance tests read the real Lambda files, so a copy that drifts fails them.
 */

/** The kit's flag titles by rule id; a rule with no title here is not listed. */
export const FLAG_TITLES: Record<string, string> = {
  'RULE-SLA-002': 'Waiting too long in {stage}',
  'RULE-SLA-001': 'Over time in {stage}',
  'RULE-FEEDBACK-001': 'Feedback overdue from {name}',
  'RULE-MISSED-001': 'Missed interview',
  'RULE-PANEL-001': 'Panel split on {name}',
  'RULE-STRONGNO-001': 'Strong no from {name}: read before deciding',
  'RULE-DECISION-001': 'Decision needed on {name}',
  'RULE-APPROVAL-001': 'Offer approval waiting',
  'RULE-OFFER-001': 'Offer expires {day}',
  'RULE-QUIET-001': '{name} has gone quiet',
  'RULE-QUIETSTRONG-001': 'Strong candidate going quiet',
};

const OPEN = ['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER'];
const QUIET_CONDITIONS = [
  { signal: 'CANDIDATE_STAGE', operator: 'in', value: OPEN },
  { signal: 'DAYS_SINCE_HEARD_FROM', operator: 'greaterThanOrEqual', value: { setting: 'SLA_THRESHOLDS.quietAfterDays' } },
  { signal: 'LAST_HEARD_FROM_SOURCE', operator: 'in', value: ['APPLIED', 'OFFER_ANSWERED', 'INTERVIEW_DONE', 'HR_RECORDED'] },
  { signal: 'NEXT_INTERVIEW_IN_FUTURE', operator: 'equals', value: false },
];
const CHECK = { type: 'DRAFT_CANDIDATE_MESSAGE', template: 'candidate_check_in', cooldown: 24 };

/** The built-in copies of the two gone-quiet rules, for a company whose saved version never held them. */
export const ADDED_RULES: any[] = [
  { id: 'RULE-QUIET-001', name: 'Gone quiet', enabled: true, severity: 'MEDIUM', targetRoles: ['HR_RECRUITMENT', 'HIRING_MANAGER'], conditions: QUIET_CONDITIONS, action: { ...CHECK } },
  {
    id: 'RULE-QUIETSTRONG-001', name: 'Strong candidate going quiet', enabled: true, severity: 'HIGH', targetRoles: ['HR_RECRUITMENT', 'HIRING_MANAGER'], supersedes: ['RULE-QUIET-001'],
    conditions: [...QUIET_CONDITIONS, { signal: 'FINAL_SCORE', operator: 'greaterThanOrEqual', value: { setting: 'SLA_THRESHOLDS.strongScoreAtLeast' } }], action: { ...CHECK },
  },
];
export const RETIRED_RULE_IDS = ['RULE-DROP-001', 'RULE-COOLING-001', 'RULE-HIPO-001', 'RULE-FASTTRACK-001', 'RULE-RISK-001', 'RULE-EVAL-001'];

/** The built-in copies of the added rules this list lacks (a fresh copy each time), in ADDED_RULES order. */
export const missingAdded = (rules: any[]): any[] => {
  const have = new Set(rules.map((r) => r?.id));
  return ADDED_RULES.filter((r) => !have.has(r.id)).map((r) => structuredClone(r));
};

/** What the engine runs: the stored rules without the retired ids, then the added rules the list lacks. */
export const withAddedRules = (rules: any[]): any[] => [...rules.filter((r) => !RETIRED_RULE_IDS.includes(r?.id)), ...missingAdded(rules)];

/** Equal by value; the key order inside an object does not count (DynamoDB does not keep it). */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => sameValue(x, (b as unknown[])[i]));
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  return ka.length === kb.length && ka.every((k) => k in (b as object) && sameValue((a as any)[k], (b as any)[k]));
}

/** "Shown to" from the rule's own saved roles: only words the kit has; empty when any target has no kit word. */
export function shownTo(roles: unknown): Array<'hr' | 'hiring-manager'> {
  if (!Array.isArray(roles) || roles.some((r) => r !== 'HR_RECRUITMENT' && r !== 'HIRING_MANAGER')) return [];
  return [...(roles.includes('HR_RECRUITMENT') ? ['hr' as const] : []), ...(roles.includes('HIRING_MANAGER') ? ['hiring-manager' as const] : [])];
}

const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/**
 * The Threshold cell: only while the rule's saved conditions equal the Standard pack's for that id (`standard`), else empty.
 * The gone-quiet numbers come from the company's Time limits, or the engine's defaults 5 and 4.
 */
export function threshold(rule: any, standard: any[], limits: any): string {
  const std = standard.find((s) => s?.id === rule.id);
  if (!std || !sameValue(rule.conditions, std.conditions)) return '';
  switch (rule.id) {
    case 'RULE-SLA-001': return 'Stage time limit is missed';
    case 'RULE-PANEL-001': case 'RULE-STRONGNO-001': case 'RULE-DECISION-001': return 'None';
    case 'RULE-QUIET-001': { const n = num(limits?.quietAfterDays, 5); return `${n} ${n === 1 ? 'day' : 'days'} with no contact`; }
    case 'RULE-QUIETSTRONG-001': { const n = num(limits?.strongScoreAtLeast, 4); return `${Number.isInteger(n) ? n : n.toFixed(1)} out of 5, strong`; }
    default: return '';
  }
}
