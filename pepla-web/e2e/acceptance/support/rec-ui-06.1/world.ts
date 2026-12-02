import { realDefaults } from '../rec-ui-06/settings-fake';

/**
 * REC-UI-06 step B (NH-232): the companies' saved flag rules (INTELLIGENCE_RULES) and Time limits for the Flags tests, with the rows the
 * page must draw for each, written out in full from the checked flags map (onboarding-cards/specs/NH-232-flags-map.md, round 2 PASS, with
 * its three amber additions). The Standard pack's rules are read from the real lambda/shared/recruitment-settings.mjs (DEFAULTS), so a
 * rule here is "as the Standard pack" only when it really is.
 *
 * Expected row: [kit title, Threshold cell, Shown to (role words in order), On].
 */

export type Expect = [title: string, threshold: string, shownTo: string[], on: boolean];
const HR = 'HR';
const HM = 'Hiring manager';
const clone = <T>(v: T): T => structuredClone(v);

/** The Standard pack's eleven rules, in the pack's order. */
export const standard = (): any[] => clone(realDefaults()['INTELLIGENCE_RULES'].rules);
export const std = (id: string): any => standard().find((r) => r.id === id)!;
const tweak = (id: string, f: (r: any) => void): any => { const r = std(id); f(r); return r; };

/** A retired rule in a shape the real save check takes (flags map check round 2, A-1): never listed, always saved back as stored. */
export const RETIRED = { id: 'RULE-RISK-001', name: 'High risk', enabled: true, severity: 'HIGH', targetRoles: ['HR_RECRUITMENT'], conditions: [{ signal: 'RISK_SCORE', operator: 'greaterThanOrEqual', value: 60 }], action: { type: 'NOTIFY', cooldown: 24 } };
/** A rule with no kit title, with keys this app does not know (`description`, `category`, `action.priority`): never listed, saved back as stored. */
export const UNTITLED = { id: 'RULE-CUSTOM-001', name: 'Our own check', description: 'Kept exactly as stored', category: 'ours', enabled: true, severity: 'LOW', targetRoles: ['HR_RECRUITMENT'], conditions: [{ signal: 'DAYS_IN_STAGE', operator: 'greaterThan', value: 30 }], action: { type: 'NOTIFY', cooldown: 48, priority: 'LOW' } };

// ---------------------------------------------------------------- company A: all eleven, in its own order, two off, with a retired and an untitled rule

export const A_VERSION = 7;
export function rulesA(): any[] {
  return [
    std('RULE-QUIETSTRONG-001'), // carries `supersedes`
    std('RULE-SLA-002'),
    clone(RETIRED),
    tweak('RULE-SLA-001', (r) => { r.description = 'Ours: over the stage limit'; r.category = 'time'; }),
    std('RULE-FEEDBACK-001'),
    tweak('RULE-MISSED-001', (r) => { r.enabled = false; }),
    clone(UNTITLED),
    std('RULE-PANEL-001'),
    std('RULE-STRONGNO-001'),
    std('RULE-DECISION-001'),
    tweak('RULE-APPROVAL-001', (r) => { r.action.priority = 'HIGH'; }),
    tweak('RULE-OFFER-001', (r) => { r.enabled = false; }),
    std('RULE-QUIET-001'),
  ];
}
/** A's rows with A's live Time limits (step A world: quietAfterDays 6, strongScoreAtLeast 4.5). */
export const ROWS_A: Expect[] = [
  ['Strong candidate going quiet', '4.5 out of 5, strong', [HR, HM], true],
  ['Waiting too long in {stage}', '', [HR], true],
  ['Over time in {stage}', 'Stage time limit is missed', [HR, HM], true],
  ['Feedback overdue from {name}', '', [HR], true],
  ['Missed interview', '', [HR], false],
  ['Panel split on {name}', 'None', [], true],
  ['Strong no from {name}: read before deciding', 'None', [], true],
  ['Decision needed on {name}', 'None', [], true],
  ['Offer approval waiting', '', [], true],
  ['Offer expires {day}', '', [HR], false],
  ['{name} has gone quiet', '6 days with no contact', [HR, HM], true],
];

// ---------------------------------------------------------------- a company saved before the gone-quiet rules existed (as dev's is)

export const NINE_VERSION = 4;
/** The nine pre-REC-17 rules in the pack's order, then a retired rule and an untitled one; no RULE-QUIET-001, no RULE-QUIETSTRONG-001. */
export function rulesNine(): any[] {
  return [...standard().filter((r) => !['RULE-QUIET-001', 'RULE-QUIETSTRONG-001'].includes(r.id)), clone(RETIRED), clone(UNTITLED)];
}
/** Its rows when the Time limits lack quietAfterDays and strongScoreAtLeast (the engine's defaults 5 and 4.0). */
export const ROWS_NINE_DEFAULT_LIMITS: Expect[] = [
  ['Over time in {stage}', 'Stage time limit is missed', [HR, HM], true],
  ['Waiting too long in {stage}', '', [HR], true],
  ['Feedback overdue from {name}', '', [HR], true],
  ['Panel split on {name}', 'None', [], true],
  ['Decision needed on {name}', 'None', [], true],
  ['Offer approval waiting', '', [], true],
  ['Offer expires {day}', '', [HR], true],
  ['Missed interview', '', [HR], true],
  ['Strong no from {name}: read before deciding', 'None', [], true],
  ['{name} has gone quiet', '5 days with no contact', [HR, HM], true],
  ['Strong candidate going quiet', '4 out of 5, strong', [HR, HM], true],
];

// ---------------------------------------------------------------- a company holding one gone-quiet rule but not the other

export const ONE_QUIET_VERSION = 6;
/** The nine pre-REC-17 rules, then RULE-QUIET-001 (saved off), then a retired and an untitled rule; no RULE-QUIETSTRONG-001. */
export function rulesOneQuiet(): any[] {
  return [...standard().filter((r) => !['RULE-QUIET-001', 'RULE-QUIETSTRONG-001'].includes(r.id)), { ...std('RULE-QUIET-001'), enabled: false }, clone(RETIRED), clone(UNTITLED)];
}
/** Its rows with A's Time limits: its own gone-quiet rule where stored, then only the missing built-in copy. */
export const ROWS_ONE_QUIET: Expect[] = [
  ['Over time in {stage}', 'Stage time limit is missed', [HR, HM], true],
  ['Waiting too long in {stage}', '', [HR], true],
  ['Feedback overdue from {name}', '', [HR], true],
  ['Panel split on {name}', 'None', [], true],
  ['Decision needed on {name}', 'None', [], true],
  ['Offer approval waiting', '', [], true],
  ['Offer expires {day}', '', [HR], true],
  ['Missed interview', '', [HR], true],
  ['Strong no from {name}: read before deciding', 'None', [], true],
  ['{name} has gone quiet', '6 days with no contact', [HR, HM], false],
  ['Strong candidate going quiet', '4.5 out of 5, strong', [HR, HM], true],
];

// ---------------------------------------------------------------- a company that changed some rules

export const CHANGED_VERSION = 12;
export function rulesChanged(): any[] {
  return [
    tweak('RULE-SLA-001', (r) => { r.targetRoles = ['HR_RECRUITMENT']; }),
    std('RULE-SLA-002'),
    tweak('RULE-FEEDBACK-001', (r) => { r.targetRoles = ['HR_RECRUITMENT', 'HIRING_MANAGER']; }),
    tweak('RULE-PANEL-001', (r) => { r.targetRoles = ['HIRING_MANAGER', 'HR_RECRUITMENT']; r.conditions.push({ signal: 'CANDIDATE_STAGE', operator: 'in', value: ['INTERVIEW'] }); }),
    tweak('RULE-DECISION-001', (r) => { r.conditions[0].value = false; }),
    tweak('RULE-APPROVAL-001', (r) => { r.targetRoles = ['HR_RECRUITMENT']; }),
    tweak('RULE-OFFER-001', (r) => { r.targetRoles = ['APPROVER']; }),
    tweak('RULE-MISSED-001', (r) => { r.targetRoles = ['HIRING_MANAGER']; }),
    tweak('RULE-STRONGNO-001', (r) => { r.targetRoles = ['HR_RECRUITMENT', 'PANEL_MEMBER']; }),
    tweak('RULE-QUIET-001', (r) => { r.targetRoles = ['HR_RECRUITMENT']; r.conditions[1].value = 9; }),
    tweak('RULE-QUIETSTRONG-001', (r) => { r.conditions = [r.conditions[1], r.conditions[0], ...r.conditions.slice(2)]; }),
  ];
}
/** Changed cells are the true ones or empty (flags map rules 3 and 4): roles from the row's own saved roles, Threshold only while equal. */
export const ROWS_CHANGED: Expect[] = [
  ['Over time in {stage}', 'Stage time limit is missed', [HR], true], // roles changed, conditions as the pack's
  ['Waiting too long in {stage}', '', [HR], true],
  ['Feedback overdue from {name}', '', [HR, HM], true],
  ['Panel split on {name}', '', [HR, HM], true], // one more condition: no longer the pack's; roles shown HR first
  ['Decision needed on {name}', '', [], true], // a literal changed
  ['Offer approval waiting', '', [HR], true],
  ['Offer expires {day}', '', [], true], // APPROVER has no kit word
  ['Missed interview', '', [HM], true], // Hiring manager alone: no HR
  ['Strong no from {name}: read before deciding', 'None', [], true], // PANEL_MEMBER has no kit word: the whole cell is empty
  ['{name} has gone quiet', '', [HR], true], // a fixed 9 in place of the Time limits setting
  ['Strong candidate going quiet', '', [HR, HM], true], // the same conditions in another order
];

// ---------------------------------------------------------------- the pack's rules, read back with each condition's keys in another order

export const REORDERED_VERSION = 5;
export function rulesReordered(): any[] {
  return standard().map((r) => ({ ...r, conditions: r.conditions.map((c: any) => ({ value: c.value, operator: c.operator, signal: c.signal })) }));
}
/** As the pack's rows: key order inside a condition does not count (flags map rule 4, round 2 A-2). With A's Time limits. */
export const ROWS_REORDERED: Expect[] = [
  ['Over time in {stage}', 'Stage time limit is missed', [HR, HM], true],
  ['Waiting too long in {stage}', '', [HR], true],
  ['Feedback overdue from {name}', '', [HR], true],
  ['Panel split on {name}', 'None', [], true],
  ['Decision needed on {name}', 'None', [], true],
  ['Offer approval waiting', '', [], true],
  ['Offer expires {day}', '', [HR], true],
  ['Missed interview', '', [HR], true],
  ['Strong no from {name}: read before deciding', 'None', [], true],
  ['{name} has gone quiet', '6 days with no contact', [HR, HM], true],
  ['Strong candidate going quiet', '4.5 out of 5, strong', [HR, HM], true],
];

// ---------------------------------------------------------------- company B

export const B_VERSION = 21;
export function rulesB(): any[] { return standard().map((r) => (r.id === 'RULE-PANEL-001' ? { ...r, enabled: false } : r)); }
/** B's Time limits for the Flags tests: other gone-quiet numbers than A's. */
export const SLA_B = { version: 17, data: { APPLIED: 120, SCREENING: 48, INTERVIEW: 240, OFFER: 96, quietAfterDays: 9, strongScoreAtLeast: 3 } };
export const ROWS_B: Expect[] = [
  ['Over time in {stage}', 'Stage time limit is missed', [HR, HM], true],
  ['Waiting too long in {stage}', '', [HR], true],
  ['Feedback overdue from {name}', '', [HR], true],
  ['Panel split on {name}', 'None', [], false],
  ['Decision needed on {name}', 'None', [], true],
  ['Offer approval waiting', '', [], true],
  ['Offer expires {day}', '', [HR], true],
  ['Missed interview', '', [HR], true],
  ['Strong no from {name}: read before deciding', 'None', [], true],
  ['{name} has gone quiet', '9 days with no contact', [HR, HM], true],
  ['Strong candidate going quiet', '3 out of 5, strong', [HR, HM], true],
];

/** The pack's rows (nothing saved), with a given pair of gone-quiet texts. */
export const rowsStandard = (quiet: string, strong: string): Expect[] => [
  ['Over time in {stage}', 'Stage time limit is missed', [HR, HM], true],
  ['Waiting too long in {stage}', '', [HR], true],
  ['Feedback overdue from {name}', '', [HR], true],
  ['Panel split on {name}', 'None', [], true],
  ['Decision needed on {name}', 'None', [], true],
  ['Offer approval waiting', '', [], true],
  ['Offer expires {day}', '', [HR], true],
  ['Missed interview', '', [HR], true],
  ['Strong no from {name}: read before deciding', 'None', [], true],
  ['{name} has gone quiet', quiet, [HR, HM], true],
  ['Strong candidate going quiet', strong, [HR, HM], true],
];

/** What the kit draws that must never show on the page (the kit's sample numbers and rows the engine never runs, the left-out parts). */
export const NEVER_FLAGS = [
  '14 days with no contact', 'Less than 3 days left in the stage', 'Less than 3 days before it expires', '60 of 100', 'High risk', 'Could skip an optional round',
  '13 flags', '12 on', 'Published by', 'Compare', 'Edit', 'Actions', 'Masked', 'SLA', 'RULE-', 'Our own check', 'HR admin', 'Decider', 'Approver', 'Panel member',
  'Gone quiet', 'Over the time limit', 'Close to the time limit', 'Strong no to read', 'Offer close to expiry', 'Version 6',
];
