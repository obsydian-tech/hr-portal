import { normaliseStage } from './recruitment-stages.mjs';

// REC-09: the one place a rule's conditions are judged (the stream job and the tiles both use it), and the shape of a rule.
export const TARGETS = ['HR_RECRUITMENT', 'HIRING_MANAGER', 'PANEL_MEMBER', 'DECIDER', 'APPROVER'];
export const ACTIONS = ['NOTIFY', 'DRAFT_CANDIDATE_MESSAGE'];

export function evaluateCondition(value, operator, expected) {
  switch (operator) {
    case 'equals': return value === expected;
    case 'notEquals': return value !== expected;
    case 'greaterThan': return value > expected;
    case 'lessThan': return value < expected;
    case 'greaterThanOrEqual': return value >= expected;
    case 'lessThanOrEqual': return value <= expected;
    case 'in': return Array.isArray(expected) && expected.includes(value);
    case 'notIn': return Array.isArray(expected) && !expected.includes(value);
    default: return false;
  }
}
/** A named setting ('SLA_THRESHOLDS.quietAfterDays') from the candidate's settings, or its default. */
export function settingValue(settings, name) {
  const [type, field] = String(name).split('.');
  const v = settings?.[type]?.[field];
  return typeof v === 'number' ? v : DEFAULT_LIMITS[name];
}
const DEFAULT_LIMITS = { 'SLA_THRESHOLDS.quietAfterDays': 5, 'SLA_THRESHOLDS.strongScoreAtLeast': 4.0 };
const OPEN = ['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER'];
// REC-03.3: a stage condition reads both sides as stage codes. For in/equals an old name counts only when it is an open stage; for
// notIn/notEquals every old name maps to its code. A name the stage file does not know matches nothing.
function stageCondition(value, operator, expected) {
  const code = normaliseStage(value);
  if (code === undefined) return false;
  const loose = operator === 'notIn' || operator === 'notEquals';
  const name = (n) => { const c = normaliseStage(n); if (c === undefined) return undefined; return c === n || loose || OPEN.includes(c) ? c : undefined; };
  const want = Array.isArray(expected) ? expected.map(name).filter((c) => c !== undefined) : name(expected);
  if (!Array.isArray(expected) && want === undefined) return operator === 'notEquals';
  return evaluateCondition(code, operator, want);
}
/** { matched, seen } : seen lists each signal the rule read, with its value. */
export function judge(rule, signals, settings = {}) {
  const seen = [];
  for (const c of rule.conditions ?? []) {
    let v = signals?.[c.signal];
    if (v === undefined || v === null) return { matched: false, seen };
    if (c.path && typeof v === 'object') v = v[c.path];
    if (v === undefined || v === null) return { matched: false, seen };
    if (!seen.some((s) => s.signal === c.signal)) seen.push({ signal: c.signal, value: signals[c.signal] });
    const limit = c.value && typeof c.value === 'object' && !Array.isArray(c.value) && typeof c.value.setting === 'string' ? settingValue(settings, c.value.setting) : c.value;
    const ok = c.signal === 'CANDIDATE_STAGE' && typeof v === 'string' ? stageCondition(v, c.operator, limit) : evaluateCondition(v, c.operator, limit);
    if (limit === undefined || !ok) return { matched: false, seen };
  }
  return { matched: true, seen };
}
// Rules the engine no longer fires (REC-09 rules 1 and changes of 28 Nov; the quiet rules of REC-17 are built in there).
export const RETIRED = ['RULE-EVAL-001', 'RULE-DROP-001', 'RULE-COOLING-001', 'RULE-HIPO-001', 'RULE-FASTTRACK-001', 'RULE-RISK-001'];

// REC-UI-05.2: the two time rules whose tiles carry why.facts, and the fresh SLA_STATUS each is about.
export const TIME_RULE_STATUS = Object.freeze({ 'RULE-SLA-001': 'BREACHED', 'RULE-SLA-002': 'AT_RISK' });

// NH-345: the two offer rules whose tiles carry the live offer, and the offer state each is about.
export const OFFER_RULE_STATE = Object.freeze({ 'RULE-APPROVAL-001': 'WAITING_APPROVAL', 'RULE-OFFER-001': 'SENT' });
