import type { BrowserContext, Locator, Page, Route } from '@playwright/test';
import { ON_DEV } from '../fixtures';
import type { ModulesFake } from '../mod-02/modules-fake';
import {
  PASSWORD, WHO, answerProblems, iso, requestProblems, type Call, type Cand, type Co, type HireFake, type Who,
} from '../rec-ui/harness';
// The record fixture (rec-ui-02.3, read only) answers GET /v1/candidates/{id} for the Batsi note on the Overview (rule 5).
import { expect, test as base } from '../rec-ui-02/record';

/**
 * REC-UI-05 step A · Batsi flags on Today, "Why Batsi flagged this", the Batsi note on the candidate Overview and the reminder
 * drafts on "Waiting for you" (Jira NH-231, epic NH-223, amber; lock acceptance-lock/rec-ui-05).
 * Spec: onboarding-cards/specs/REC-UI-05.md rules 1 to 12, AC-1 to AC-12 (step A), with its round 1 fixes F-1 to F-7.
 * Notes and the test writer's decisions: ../../cards/rec-ui-05.md.
 *
 * The harness (support/rec-ui/harness.ts, locked by rec-ui-01) answers the candidate list, and the record fixture
 * (support/rec-ui-02/record.ts, locked by rec-ui-02.3) the candidate record; both are used as they are. This file adds its own routes
 * on the same browser context for the paths they do not answer:
 *   GET  /v1/intelligence/tiles                     as lambda/getIntelligenceTiles answers it on develop e1d8579 (REC-09): rule tiles
 *        (mode per-entity, id tile-{candidateId}-{ruleId}, the old app's signals/actions/description, `why`) and summary tiles
 *        (mode aggregate, title = the rule id, "{n} items require attention");
 *   POST /v1/intelligence/tiles/{id}/acknowledge|dismiss|snooze  (exist; this card never calls them: U-14);
 *   GET  /v1/drafts, PATCH /v1/drafts/{id}, POST /v1/drafts/{id}/dismiss|send  as lambda/manageDrafts answers them (REC-09): the
 *        `view()` shape { id, candidateId, candidateName, toEmail, kind, body, status, createdAt }, oldest first, 400 INVALID_BODY,
 *        409 NOT_OPEN, 404 { error: 'Not found' } for another company's id; `title` only while `g19` is on (gap G-19). Child lock
 *        rec-ui-05.7 (NH-344): the company's reminder email switch (`draftEmails`, off unless a test puts it on). The list carries
 *        `can_send: true` on a draft with a subject while it is on; a send answers a repeated Idempotency-Key with its first answer, then
 *        409 NOT_OPEN, 409 CANDIDATE_EMAILS_OFF, 409 NO_SUBJECT, in that order;
 *   GET  /agent/v1/actions/pending and the approve/reject routes (step B: recorded, never needed in step A);
 *   the model hosts and Ask Batsi's chat route (AC-9): recorded and refused.
 * Every request is recorded with its sign-in, body and Idempotency-Key, and every method and path is checked against
 * api/openapi.yaml (REC-14 rule 17, as the harness does); a request the file does not have fails the test.
 *
 * Nothing here calls Bedrock or any paid AI.
 */

// ---------------------------------------------------------------- the words
/** Kit text (DS 6f59033 Dashboard, Why this flag, Proposals waiting, Candidate: overview), Iggie's 28 Nov Q-B words and reused app words. */
export const W = {
  overdue: 'Overdue', overdueMeta: 'Past their stage time limit',
  dueSoon: 'Due soon', dueSoonMeta: 'Within a day of the limit',
  active: 'Active pipeline',
  actions: 'My actions today',
  needYou: (n: number) => `${n} things need you`,
  viewAll: (n: number) => `View all ${n}`,
  pipeline: 'Pipeline', pipelineTable: 'Pipeline by stage', columns: ['Stage', 'Health', 'Candidates'] as const,
  stages: ['Applied', 'Screening', 'Interview', 'Offer'] as const,
  noticed: 'Batsi noticed',
  openCandidate: 'Open candidate',
  why: 'Why Batsi flagged this',
  rule: 'Rule', saw: 'What it saw', settings: 'Settings version', version: (n: number) => `Settings version ${n}`,
  close: 'Close',
  waiting: 'Waiting for you',
  suggested: 'Suggested by Batsi',
  edit: 'Edit', decline: 'Decline', approve: 'Approve',
  /** D-T-05.5: the app's existing interview words (interview-words.ts `save`, `cancel`), reused; the kit draws no edit state. */
  save: 'Save', cancel: 'Cancel',
  note: 'Batsi changes nothing until you approve.',
  /** The record pages' generic failure line (not-hired-dialog.ts SAVE_FAIL), U-1. */
  saveFail: 'Your change could not be saved. Try again.',
  /** D-T-05.3: the candidate record's not-found line, for a flag that is not in the caller's own tiles answer. */
  notFound: 'This candidate could not be found.',
  daysInStage: (n: number) => `${n} days in stage`,
  noContact: (n: number) => `No contact for ${n} days`,
};

/** Words that may never be on a screen of this card (AC-11). "Evaluation" is checked as a stage word in the meta lines too. */
export const NEVER = /\b(Masked|SLA|High risk|Could skip an optional round|items require attention|talent team|Rejected|Evaluation)\b/;
/** Signal names, codes and raw values that never reach the screen (F-1, U-13). */
export const SIGNAL_WORDS = /\b(OFFER_DAYS_TO_EXPIRY|INTERVIEW_MISSED|HR_RECORDED|FINAL_SCORE|DAYS_IN_CURRENT_STAGE|DAYS_SINCE_HEARD_FROM|LAST_HEARD_FROM_SOURCE|NEXT_INTERVIEW_IN_FUTURE|CANDIDATE_STAGE|APPROVAL_STEP_AGE|PANEL_SCORE_SPREAD|STRONG_NO_COUNT|FEEDBACK_HOURS_OVERDUE|ALL_INTERVIEWS_DONE|RULE-[A-Z]+-\d+|SLA_STATUS|BREACHED|true|false)\b/;

// ---------------------------------------------------------------- the people
const SUNBIRD = 'sunbird-bakery.co.za';
const person = (email: string, given: string, family: string, groups: string[], company: Co, lands: Who['lands']): Who => ({
  email: `${email}@${SUNBIRD}`, givenName: given, familyName: family, groups, password: PASSWORD, company, lands, full: `${given} ${family}`,
});
export const P = {
  recruiter: WHO.recruiterA,
  recruiter2: WHO.recruiter2A,
  /** Company B's Recruiter. B has Recruitment off in the modules fake; the company walk turns it on for B (as rec-ui-04 AC-11 does). */
  recruiterB: WHO.recruiterB,
  recruiterC: WHO.recruiterC,
  hrNoTick: WHO.hrNoTickA,
  tickOnly: WHO.tickOnlyA,
  employee: WHO.employeeA,
  admin: WHO.adminA,
  manager: WHO.managerA,
  /** An approver: an employee who holds the Approve offers tick (REC-UI-04 D-T-04.3). */
  approver: person('sipho.ndlovu', 'Sipho', 'Ndlovu', ['employee', 'perm-approve-offers'], 'A', '/start'),
  /** IT-only: an employee in the IT group, no HR, no Recruitment tick. */
  itOnly: person('musa.mahlangu', 'Musa', 'Mahlangu', ['employee', 'it'], 'A', '/start'),
} satisfies Record<string, Who>;

// ---------------------------------------------------------------- the data
export type RuleId =
  | 'RULE-SLA-002' | 'RULE-SLA-001' | 'RULE-FEEDBACK-001' | 'RULE-MISSED-001' | 'RULE-PANEL-001' | 'RULE-STRONGNO-001' | 'RULE-DECISION-001'
  | 'RULE-APPROVAL-001' | 'RULE-OFFER-001' | 'RULE-QUIET-001' | 'RULE-QUIETSTRONG-001';
/** The 11 approved titles (lambda/shared/flag-titles.mjs on develop, plus REC-17's two in PR 585). The app never writes one. */
export const TITLES: Record<RuleId, string> = {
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
export const STAGE_TIME_RULES: RuleId[] = ['RULE-SLA-001', 'RULE-SLA-002'];
export const QUIET_RULES: RuleId[] = ['RULE-QUIET-001', 'RULE-QUIETSTRONG-001'];

export type Seen = { signal: string; value: unknown };
/**
 * REC-UI-05.2 (child lock rec-ui-05.2, NH-331): the values the server judged for the two time rules, as rec-09.8 sends them in
 * `why.facts` (spec REC-UI-05.2 R-1.2). Values only; a field the server cannot fill is left out.
 */
export type Facts = { stage?: string; daysInStage?: number; enteredStageOn?: string; limitHours?: number; dueAt?: string; limitVersion?: number };
/** A tile exactly as getIntelligenceTiles sends it, plus `company` (the fake's own field, never sent). */
export type Tile = {
  id: string; mode: 'per-entity' | 'aggregate'; priority: string; title: string; description: string; entityType: 'CANDIDATE';
  entityId: string | null; entityName: string | null; currentStage: string | null; signals: unknown[]; actions: unknown[]; createdAt: string;
  ruleId: string; why?: { rule_id: string; signals_seen: Seen[]; rule_version: number | null; facts?: Facts }; count?: number; routeTarget?: unknown;
  company: Co;
};

/**
 * One shown flag of the seeded world: what the server sends and what the screen must show for it.
 * `facts` (rec-ui-05.2) is what the server sends in `why.facts` for a time flag; `rows` is then the Why panel's exact pairs (R-3), with the
 * lines of one `dd` joined by a new line.
 */
export type Flag = { key: string; rule: RuleId; cand: string; name: string; title: string; meta: string; saw: string | null; version: number; facts?: Facts; rows?: Array<[string, string]> };

const NOW = Date.UTC(2026, 10, 19, 8, 0, 0); // the harness's page time: Thu 19 Nov 2026 10:00 in Johannesburg
const oldPills = (stage: string) => [{ label: 'Stage', value: stage, type: 'info' }, { label: 'SLA', value: 'BREACHED', type: 'danger' }, { label: 'Score', value: 'Score 82%', type: 'info' }];
const oldActions = (cand: string) => [{ id: 'view', label: 'View', icon: 'pi pi-eye', type: 'secondary', route: `/platform/talentflow/candidates/${cand}` }];

/** A rule tile as tilesFromRules makes it: description equals title; the old pills and links ride along (never shown). */
export function ruleTile(company: Co, cand: string, name: string, ruleId: string, title: string, currentStage: string | null, seen: Seen[], version: number | null = 4, at = iso(NOW - 3_600_000), facts?: Facts): Tile {
  return {
    id: `tile-${cand}-${ruleId}`, mode: 'per-entity', priority: 'HIGH', title, description: title, entityType: 'CANDIDATE', entityId: cand, entityName: name,
    currentStage, signals: oldPills(currentStage ?? ''), actions: oldActions(cand), createdAt: at, ruleId,
    why: { rule_id: ruleId, signals_seen: seen, rule_version: version, ...(facts ? { facts } : {}) }, company,
  };
}
/** The summary tile applyAggregationModel adds after 3 or more tiles of one rule (never shown: Q-E, D-RUI-05.7). */
export function summaryTile(company: Co, ruleId: string, n: number): Tile {
  return {
    id: `tile-aggregate-${ruleId}`, mode: 'aggregate', priority: 'HIGH', title: ruleId, description: `${n} items require attention`, entityType: 'CANDIDATE',
    entityId: null, entityName: null, currentStage: null, signals: [],
    actions: [{ id: 'view-all', label: 'View All', icon: 'pi pi-list', type: 'primary', route: '/platform/talentflow/candidates' }],
    createdAt: iso(NOW - 600_000), ruleId, count: n, routeTarget: { view: 'candidates', filters: { ruleId, role: 'HR_RECRUITMENT' } }, company,
  };
}

/**
 * Company A's 11 shown flags, in the server's order (deliberately not grouped by rule), on the harness's candidates.
 * `meta` and `saw` are what rule 3 and rule 4 put on screen for each one.
 */
export const FLAGS: Flag[] = [
  { key: 'offer', rule: 'RULE-OFFER-001', cand: 'cand-kagiso', name: 'Kagiso Molefe', title: 'Offer expires Friday', meta: 'Kagiso Molefe · Offer', saw: 'Kagiso Molefe · Offer · Offer ends in 1 day', version: 4 }, // child lock rec-ui-05.4 (NH-347 U-13)
  { key: 'overTime', rule: 'RULE-SLA-001', cand: 'cand-bongani', name: 'Bongani Mthembu', title: 'Over time in Interview', meta: 'Bongani Mthembu · 9 days in stage', saw: 'Bongani Mthembu · Interview · 9 days in stage', version: 4,
    // rec-ui-05.2: in Interview since 10 Nov 08:00 UTC, limit 96 hours, so due 14 Nov 08:00 UTC: 5 SAST days before the page's 19 Nov.
    facts: { stage: 'INTERVIEW', daysInStage: 9, enteredStageOn: '2026-11-10', limitHours: 96, dueAt: '2026-11-14T08:00:00.000Z', limitVersion: 3 },
    rows: [['What it saw', 'Bongani Mthembu · Interview · 9 days in stage\nOverdue by 5 days'], ['Rule', 'Interview time limit: 4 days'], ['Time limits', 'Version 3']] },
  { key: 'feedback', rule: 'RULE-FEEDBACK-001', cand: 'cand-tendai', name: 'Tendai Ncube', title: 'Feedback overdue from Thabo Khumalo', meta: 'Tendai Ncube · Interview', saw: null, version: 4 },
  { key: 'quiet', rule: 'RULE-QUIET-001', cand: 'cand-amahle', name: 'Amahle Dlamini', title: 'Amahle Dlamini has gone quiet', meta: 'Applied · No contact for 5 days', saw: 'Amahle Dlamini · Applied · No contact for 5 days', version: 7 },
  { key: 'missed', rule: 'RULE-MISSED-001', cand: 'cand-w3', name: 'Pule Maseko', title: 'Missed interview', meta: 'Pule Maseko · Interview', saw: null, version: 4 },
  { key: 'strongNo', rule: 'RULE-STRONGNO-001', cand: 'cand-bongani', name: 'Bongani Mthembu', title: 'Strong no from Sipho Ndlovu: read before deciding', meta: 'Bongani Mthembu · Interview', saw: null, version: 4 },
  { key: 'waiting', rule: 'RULE-SLA-002', cand: 'cand-ayanda', name: 'Ayanda Mkhize', title: 'Waiting too long in Screening', meta: 'Ayanda Mkhize · 6 days in stage', saw: 'Ayanda Mkhize · Screening · 6 days in stage', version: 5,
    // rec-ui-05.2: in Screening since 13 Nov 08:00 UTC, limit 192 hours (8 days), 6 of 8 days gone (75 %), due 21 Nov 08:00 UTC.
    facts: { stage: 'SCREENING', daysInStage: 6, enteredStageOn: '2026-11-13', limitHours: 192, dueAt: '2026-11-21T08:00:00.000Z', limitVersion: 5 },
    rows: [['What it saw', 'Ayanda Mkhize · Screening · 6 days in stage'], ['Rule', 'Flagged at three quarters of the Screening time limit (8 days)'], ['Time limits', 'Version 5']] },
  { key: 'panel', rule: 'RULE-PANEL-001', cand: 'cand-s3', name: 'Vusi Naidoo', title: 'Panel split on Vusi Naidoo', meta: 'Vusi Naidoo · Interview', saw: null, version: 4 },
  { key: 'decision', rule: 'RULE-DECISION-001', cand: 'cand-tariro', name: 'Tariro Moyo', title: 'Decision needed on Tariro Moyo', meta: 'Tariro Moyo · Screening', saw: null, version: 4 },
  { key: 'approval', rule: 'RULE-APPROVAL-001', cand: 'cand-w4', name: 'Dineo Kruger', title: 'Offer approval waiting', meta: 'Dineo Kruger · Offer', saw: 'Dineo Kruger · Offer · Waiting for approval for 3 days', version: 4 }, // child lock rec-ui-05.4 (NH-347 U-13)
  { key: 'quietStrong', rule: 'RULE-QUIETSTRONG-001', cand: 'cand-w1', name: 'Lwazi Buthelezi', title: 'Strong candidate going quiet', meta: 'Applied · No contact for 8 days', saw: 'Lwazi Buthelezi · Applied · No contact for 8 days', version: 7 },
];
export const flag = (key: string): Flag => FLAGS.find((f) => f.key === key)!;
export const tileId = (f: Flag): string => `tile-${f.cand}-${f.rule}`;

/** What each flag's rule saw (signals_seen), as judge() lists them: codes and raw values, never shown on screen but for the two numbers. */
const SEEN: Record<string, Seen[]> = {
  offer: [{ signal: 'CANDIDATE_STAGE', value: 'OFFER' }, { signal: 'OFFER_DAYS_TO_EXPIRY', value: 1 }],
  // rec-ui-05.2: what judge() gives for the two time rules (only the condition's signal); the day count now rides in why.facts.
  overTime: [{ signal: 'SLA_STATUS', value: 'BREACHED' }],
  feedback: [{ signal: 'FEEDBACK_HOURS_OVERDUE', value: 30 }],
  quiet: [{ signal: 'CANDIDATE_STAGE', value: 'APPLIED' }, { signal: 'DAYS_SINCE_HEARD_FROM', value: 5 }, { signal: 'LAST_HEARD_FROM_SOURCE', value: 'HR_RECORDED' }, { signal: 'NEXT_INTERVIEW_IN_FUTURE', value: false }],
  missed: [{ signal: 'INTERVIEW_MISSED', value: true }],
  strongNo: [{ signal: 'STRONG_NO_COUNT', value: 1 }, { signal: 'FINAL_SCORE', value: 2.1 }],
  waiting: [{ signal: 'SLA_STATUS', value: 'AT_RISK' }],
  panel: [{ signal: 'PANEL_SCORE_SPREAD', value: 2.5 }],
  decision: [{ signal: 'ALL_INTERVIEWS_DONE', value: true }],
  approval: [{ signal: 'APPROVAL_STEP_AGE', value: 3 }],
  quietStrong: [{ signal: 'CANDIDATE_STAGE', value: 'APPLIED' }, { signal: 'DAYS_SINCE_HEARD_FROM', value: 8 }, { signal: 'LAST_HEARD_FROM_SOURCE', value: 'APPLIED' }, { signal: 'FINAL_SCORE', value: 4.5 }],
};
/** currentStage as the server sends it: codes, and one old snapshot's "Interview" (rule 3: upper-cased first). */
const STAGE_SENT: Record<string, string> = {
  offer: 'OFFER', overTime: 'INTERVIEW', feedback: 'Interview', quiet: 'APPLIED', missed: 'INTERVIEW', strongNo: 'INTERVIEW', waiting: 'SCREENING',
  panel: 'INTERVIEW', decision: 'SCREENING', approval: 'OFFER', quietStrong: 'APPLIED',
};

/** Tiles that never reach the screen: retired rules, a rule with no approved title (the `?? rule.name` fall-back), company B's. */
export const HIDDEN = {
  risk: { cand: 'cand-w2', name: 'Zanele Pillay', title: 'High risk: Zanele Pillay', rule: 'RULE-RISK-001' },
  fastTrack: { cand: 'cand-s1', name: 'Karabo Jacobs', title: 'Could skip an optional round', rule: 'RULE-FASTTRACK-001' },
  ruleName: { cand: 'cand-s2', name: 'Ntombi Dlamini', title: 'Likely to drop out', rule: 'RULE-DROP-001' },
};
/** Company B's one flag (B's own candidate, harness cand-b2). rec-ui-05.2: B's own facts, a different limit and version from A's. */
export const B_FLAG = {
  cand: 'cand-b2', name: 'Mandla Cele', title: 'Over time in Interview', rule: 'RULE-SLA-001' as RuleId,
  // In Interview since 7 Nov 08:00 UTC, B's limit 72 hours, due 10 Nov 08:00 UTC: 9 SAST days before the page's 19 Nov.
  facts: { stage: 'INTERVIEW', daysInStage: 12, enteredStageOn: '2026-11-07', limitHours: 72, dueAt: '2026-11-10T08:00:00.000Z', limitVersion: 7 } as Facts,
  rows: [['What it saw', 'Mandla Cele · Interview · 12 days in stage\nOverdue by 9 days'], ['Rule', 'Interview time limit: 3 days'], ['Time limits', 'Version 7']] as Array<[string, string]>,
};

export function seedTiles(): Tile[] {
  const out: Tile[] = [];
  const hidden = (h: (typeof HIDDEN)[keyof typeof HIDDEN], stage: string) => ruleTile('A', h.cand, h.name, h.rule, h.title, stage, [{ signal: 'FINAL_SCORE', value: 4.2 }]);
  for (const f of FLAGS) {
    out.push(ruleTile('A', f.cand, f.name, f.rule, f.title, STAGE_SENT[f.key]!, SEEN[f.key]!, f.version, undefined, f.facts));
    // The hidden ones sit between the shown ones, so "first 5" and "View all" count rule tiles of approved rules only.
    if (f.key === 'overTime') out.push(hidden(HIDDEN.risk, 'SCREENING'));
    if (f.key === 'strongNo') out.push(hidden(HIDDEN.fastTrack, 'APPLIED'));
    if (f.key === 'approval') out.push(hidden(HIDDEN.ruleName, 'SCREENING'));
  }
  out.push(ruleTile('B', B_FLAG.cand, B_FLAG.name, B_FLAG.rule, B_FLAG.title, 'INTERVIEW', [{ signal: 'SLA_STATUS', value: 'BREACHED' }], 2, undefined, B_FLAG.facts));
  return out;
}

/** A reminder draft as the server stores it. `rule_id` is on the row (evaluateIntelligenceRules/index.js:1424); the answer sends it as `title` only under G-19. */
export type Draft = { id: string; candidateId: string; candidateName: string; toEmail: string; kind: string; body: string; status: 'DRAFT' | 'SENT' | 'DISMISSED'; createdAt: string; company: Co; title?: string;
  /** rec-ui-05.7: the stored subject (never sent to the page). A draft made before NH-317 has none. */
  subject?: string;
  /** rec-ui-05.7: when set, the list sends this as `can_send` whatever the switch says (a value the page must not take for `true`). */
  canSend?: unknown };
export const D = {
  amahle: 'draft-5c0a7e21-0000-4000-8000-000000000001',
  kagiso: 'draft-5c0a7e21-0000-4000-8000-000000000002',
  lwazi: 'draft-5c0a7e21-0000-4000-8000-000000000003',
  mandla: 'draft-5c0a7e21-0000-4000-8000-000000000021',
};
/** Kagiso's body holds markup the page must show as text, never as markup. */
export const MARKUP_BODY = 'Hi Kagiso, a reminder that your offer for Fleet controller expires on 20 Nov 2026. <b>Let me know</b> <a href="https://example.org/offer">here</a> if you have any questions.';
export function seedDrafts(): Draft[] {
  return [
    { id: D.amahle, candidateId: 'cand-amahle', candidateName: 'Amahle Dlamini', toEmail: 'amahle.dlamini@example.org', kind: 'candidate_check_in', status: 'DRAFT', company: 'A',
      body: 'Hi Amahle, checking in on your application for Fleet controller. Is there anything you need from us before the next step?', createdAt: '2026-11-17T08:00:00.000Z', title: 'Amahle Dlamini has gone quiet', subject: 'Your application at Sunbird Bakery' },
    { id: D.kagiso, candidateId: 'cand-kagiso', candidateName: 'Kagiso Molefe', toEmail: 'kagiso.molefe@example.org', kind: 'offer-expiry', status: 'DRAFT', company: 'A',
      body: MARKUP_BODY, createdAt: '2026-11-18T08:00:00.000Z', title: 'Offer expires Friday', subject: 'Your offer for Fleet controller at Sunbird Bakery' },
    { id: D.lwazi, candidateId: 'cand-w1', candidateName: 'Lwazi Buthelezi', toEmail: 'lwazi.buthelezi@example.org', kind: 'candidate_check_in', status: 'DRAFT', company: 'A',
      body: 'Hi Lwazi, checking in on your application for Warehouse supervisor. Is there anything you need from us before the next step?', createdAt: '2026-11-19T06:00:00.000Z', title: 'Strong candidate going quiet' },
    { id: D.mandla, candidateId: 'cand-b2', candidateName: 'Mandla Cele', toEmail: 'mandla.cele@example.org', kind: 'candidate_check_in', status: 'DRAFT', company: 'B',
      body: 'Hi Mandla, checking in on your application for Dispatch lead. Is there anything you need from us before the next step?', createdAt: '2026-11-18T09:00:00.000Z', title: 'Mandla Cele has gone quiet', subject: 'Your application at Bontle Logistics' },
  ];
}

// ---------------------------------------------------------------- the fake API
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, idempotency-key',
  'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
};
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;
export const isFlagsCall = (url: URL): boolean => /\/v1\/intelligence\/tiles(\/|$)|\/v1\/drafts(\/|$)|\/agent\/v1\/actions(\/|$)/.test(url.pathname);
/** Model hosts and Ask Batsi's chat route (AC-9). */
export const isModelCall = (url: URL): boolean =>
  /bedrock|anthropic\.com|openai\.com|generativelanguage\.googleapis\.com/.test(url.hostname) || /\/ai-chat(\/|$)|\/v1\/chat(\/|$)|\/agent\/v1\/chat(\/|$)/.test(url.pathname);

/** `after` (rec-ui-05.7), with `abort`: the request is carried out first and its answer is lost on the way back. */
export type FlagRefusal = { method: string; path: RegExp; status?: number; body?: unknown; abort?: boolean; once?: boolean; hold?: boolean; after?: boolean };

export class FlagsFake {
  readonly calls: Call[] = [];
  readonly modelCalls: string[] = [];
  readonly contractErrors: string[] = [];
  tiles: Tile[] = seedTiles();
  drafts: Draft[] = seedDrafts();
  /** Gap G-19: the drafts answer carries `title` (the server's, from the row's rule_id). Off on develop. */
  g19 = false;
  /** rec-ui-05.7: the companies whose reminder email switch is on. None on develop, on pepla-dev or in any older test. */
  readonly draftEmails = new Set<Co>();
  /** rec-ui-05.7: the drafts whose email was queued, one entry per email. */
  readonly emailed: string[] = [];
  private readonly sendAnswers = new Map<string, unknown>();
  /** Draft ids company B's list answer carries though the rows are A's (the company walk): edits and declines answer 404. */
  readonly plantedForB: string[] = [];
  /** When set, GET /v1/candidates is answered here in pages of this size (AC-2's two pages), from `pagerRows`. */
  pagerSize: number | null = null;
  pagerRows: Cand[] = [];
  pagerCounts: Record<string, number> | null = null;
  private readonly emails = new Map<string, Who>();
  private readonly refusals: FlagRefusal[] = [];
  private readonly held: Array<() => void> = [];
  private seq = 0;

  constructor(private readonly subOf: (email: string) => string | undefined, private readonly modulesOf: (co: Co) => string[], private readonly hire: HireFake) {}

  assign(who: Who): void { this.emails.set(who.email.toLowerCase(), who); }
  refuse(r: FlagRefusal): void { this.refusals.push({ once: true, ...r }); }
  release(): void { for (const go of this.held.splice(0)) go(); }
  draft(id: string): Draft { return this.drafts.find((d) => d.id === id)!; }

  async install(context: BrowserContext): Promise<void> {
    await context.route((url) => isFlagsCall(url), (route) => this.handle(route));
    await context.route((url) => isModelCall(url), (route) => { this.modelCalls.push(route.request().url()); return route.abort('blockedbyclient'); });
    // Registered after the harness, so it is asked first; it hands every other candidate call back to the harness.
    await context.route((url) => /\/v1\/candidates$/.test(url.pathname), (route) => this.pager(route));
  }

  to(method: string, path: RegExp): Call[] { return this.calls.filter((c) => c.method === method && path.test(c.path)); }
  get requests(): Call[] { return this.calls.filter((c) => c.method !== 'OPTIONS'); }
  get tileReads(): Call[] { return this.to('GET', /\/v1\/intelligence\/tiles$/); }
  get draftReads(): Call[] { return this.to('GET', /\/v1\/drafts$/); }
  get sends(): Call[] { return this.to('POST', /\/v1\/drafts\/[^/]+\/send$/); }

  private who(sub: string | null): Who | null {
    if (!sub) return null;
    for (const [email, who] of this.emails) if (this.subOf(email) === sub) return who;
    return null;
  }

  private record(route: Route): { call: Call; who: Who | null } {
    const request = route.request();
    const url = new URL(request.url());
    const authorization = request.headers()['authorization'] ?? null;
    const who = authorization && JWT.test(authorization) ? this.who(subOfBearer(authorization)) : null;
    const raw = `${request.method()} ${url.pathname}${url.search}\n${JSON.stringify(request.headers())}\n${request.postData() ?? ''}`;
    let body: unknown = null;
    try { body = request.postData() ? JSON.parse(request.postData()!) : null; } catch { body = request.postData(); }
    const call: Call = {
      seq: ++this.seq, method: request.method(), path: url.pathname, query: Object.fromEntries(url.searchParams), idempotencyKey: request.headers()['idempotency-key'] ?? null,
      body, authorization, email: who?.email ?? null, company: who?.company ?? null, raw, status: 0,
    };
    return { call, who };
  }

  private async handle(route: Route): Promise<void> {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const { call, who } = this.record(route);
    this.calls.push(call);
    const refusal = this.refusals.find((r) => r.method === call.method && r.path.test(call.path));
    if (refusal) {
      if (refusal.once) this.refusals.splice(this.refusals.indexOf(refusal), 1);
      if (refusal.hold) await new Promise<void>((go) => this.held.push(go));
      if (refusal.abort && refusal.after && who) this.route(call, who);
      if (refusal.abort) { call.status = -1; return route.abort('internetdisconnected'); }
      if (!refusal.hold || refusal.status) return this.send(route, call, refusal.status ?? 500, refusal.body ?? { error: 'Internal Server Error' });
    }
    if (!call.authorization || !JWT.test(call.authorization)) return this.send(route, call, 401, { message: 'Unauthorized' });
    if (!who) return this.send(route, call, 403, { error: 'Forbidden' });
    const wrong = requestProblems(call.method, call.path.replace(/^\/agent(?=\/v1\/)/, ''), call.query).filter(() => !call.path.startsWith('/agent/'));
    if (wrong.length) {
      this.contractErrors.push(...wrong);
      return this.send(route, call, 404, { message: 'Not Found' });
    }
    const [status, answer] = this.route(call, who);
    return this.send(route, call, status, answer);
  }

  private send(route: Route, call: Call, status: number, body: unknown): Promise<void> {
    call.status = status;
    return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'private, no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  }

  /** The manageDrafts `view()`; `title` only under G-19. Never anything else (no rule_id, no company). */
  view(d: Draft): Record<string, unknown> {
    const v: Record<string, unknown> = { id: d.id, candidateId: d.candidateId, candidateName: d.candidateName, toEmail: d.toEmail, kind: d.kind, body: d.body, status: d.status, createdAt: d.createdAt };
    if (this.g19 && d.title) v['title'] = d.title;
    return v;
  }

  private sendable(d: Draft): boolean { return this.draftEmails.has(d.company) && (d.subject ?? '').trim() !== ''; }
  /** rec-ui-05.7: a draft as the list sends it. No other answer carries `can_send`. */
  private listed(d: Draft): Record<string, unknown> {
    const v = this.view(d);
    if (d.canSend !== undefined) return { ...v, can_send: d.canSend };
    return this.sendable(d) ? { ...v, can_send: true } : v;
  }

  private route(call: Call, who: Who): [number, unknown] {
    const { method, path } = call;
    const hr = who.groups.includes('hr_staff');
    const recruiter = hr && who.groups.includes('perm-recruitment');
    const moduleOn = this.modulesOf(who.company).includes('recruitment');
    const forbidden: [number, unknown] = [403, { error: 'Forbidden' }];
    const notFound: [number, unknown] = [404, { error: 'Not found' }];
    let m: RegExpExecArray | null;

    if (path.startsWith('/agent/')) {
      if (!hr) return forbidden;
      if (/\/agent\/v1\/actions\/pending$/.test(path) && method === 'GET') return [200, { actions: [], count: 0 }];
      return notFound;
    }
    if (/\/v1\/intelligence\/tiles$/.test(path) && method === 'GET') {
      if (!hr || !moduleOn) return forbidden;
      const tiles = this.tiles.filter((t) => t.company === who.company).map(({ company: _c, ...t }) => t);
      return [200, { tiles, total: tiles.length }];
    }
    if ((m = /\/v1\/intelligence\/tiles\/([^/]+)\/(acknowledge|dismiss|snooze)$/.exec(path)) && method === 'POST') {
      if (!hr || !moduleOn) return forbidden;
      const t = this.tiles.find((x) => x.id === decodeURIComponent(m![1]!) && x.company === who.company);
      return t ? [200, { ok: true }] : notFound;
    }
    // manageDrafts: requireRecruiter, requireTenant, requireModule, then the route.
    if (!recruiter || !moduleOn) return forbidden;
    if (/\/v1\/drafts$/.test(path) && method === 'GET') {
      const mine = this.drafts.filter((d) => d.company === who.company && d.status === 'DRAFT');
      if (who.company === 'B') for (const id of this.plantedForB) { const a = this.drafts.find((d) => d.id === id); if (a) mine.push({ ...a, candidateName: B_FLAG.name, body: 'Hi Mandla, a second check-in.' }); }
      const open = mine.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      return [200, { drafts: open.map((d) => this.listed(d)) }];
    }
    if (!(m = /\/v1\/drafts\/([^/]+?)(?:\/(dismiss|send))?$/.exec(path))) return [404, { message: 'Not Found' }];
    const d = this.drafts.find((x) => x.id === decodeURIComponent(m![1]!) && x.company === who.company);
    if (!d) return notFound;
    const action = m[2] ?? (method === 'PATCH' ? 'patch' : '');
    if (action === 'patch' && method === 'PATCH') {
      const text = (call.body && typeof call.body === 'object' ? (call.body as Record<string, unknown>)['body'] : undefined);
      if (typeof text !== 'string' || text.trim() === '' || text.length > 5000) return [400, { error: 'Bad request', code: 'INVALID_BODY' }];
      if (d.status !== 'DRAFT') return [409, { error: 'Conflict', code: 'NOT_OPEN' }];
      d.body = text;
      return [200, this.view(d)];
    }
    if (action === 'dismiss' && method === 'POST') {
      if (d.status !== 'DRAFT') return [409, { error: 'Conflict', code: 'NOT_OPEN' }];
      d.status = 'DISMISSED';
      return [200, this.view(d)];
    }
    if (action === 'send' && method === 'POST') {
      // Recorded, so a test can prove what the page sends and what it never sends. Answers as the real one would (rec-ui-05.7).
      const key = call.idempotencyKey ? `${who.email}|${d.id}|${call.idempotencyKey}` : null;
      if (key && this.sendAnswers.has(key)) return [200, this.sendAnswers.get(key)];
      if (d.status !== 'DRAFT') return [409, { error: 'Conflict', code: 'NOT_OPEN' }];
      if (!this.draftEmails.has(d.company)) return [409, { error: 'Conflict', code: 'CANDIDATE_EMAILS_OFF' }];
      if (!this.sendable(d)) return [409, { error: 'Conflict', code: 'NO_SUBJECT' }];
      d.status = 'SENT';
      this.emailed.push(d.id);
      if (key) this.sendAnswers.set(key, this.view(d));
      return [200, this.view(d)];
    }
    return [404, { message: 'Not Found' }];
  }

  /** AC-2: the candidate list in pages of `pagerSize`, with `nextToken`, answered as the real list does (checked against the file). */
  private async pager(route: Route): Promise<void> {
    const request = route.request();
    if (this.pagerSize === null || request.method() !== 'GET') return route.fallback();
    const { call, who } = this.record(route);
    this.hire.calls.push(call);
    if (!who || !(who.groups.includes('hr_staff') && who.groups.includes('perm-recruitment'))) { call.status = 403; return route.fulfill({ status: 403, headers: CORS, body: JSON.stringify({ error: 'Forbidden' }) }); }
    const from = call.query['nextToken'] ? Number(Buffer.from(call.query['nextToken'], 'base64url').toString('utf8').replace(/^p/, '')) : 0;
    const page = this.pagerRows.slice(from, from + this.pagerSize);
    const live = this.pagerRows.filter((c) => c.stage !== 'NOT_HIRED');
    const counts = this.pagerCounts ?? {
      all: live.length, mine: 0, overdue: live.filter((c) => c.sla_status === 'OVERDUE' && c.stage !== 'HIRED').length,
      due_soon: live.filter((c) => c.sla_status === 'DUE_SOON' && c.stage !== 'HIRED').length, not_hired: this.pagerRows.length - live.length,
    };
    const body: Record<string, unknown> = { candidates: page.map((c) => this.hire.candRow(c)), counts };
    if (from + this.pagerSize < this.pagerRows.length) body['nextToken'] = Buffer.from(`p${from + this.pagerSize}`).toString('base64url');
    this.contractErrors.push(...answerProblems('GET /v1/candidates', 200, body));
    call.status = 200;
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  }
}

function subOfBearer(authorization: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(authorization.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch {
    return null;
  }
}

/** AC-2's candidate list: 2 Applied on track, 1 Screening due soon, 3 Interview (on track, due soon, overdue), 1 Offer overdue, 2 Hired, 1 Not hired. */
export function ac2Rows(now: number): Cand[] {
  const DAY = 86_400_000;
  const c = (id: string, name: string, stage: Cand['stage'], sla: Cand['sla_status'], due: number): Cand => ({
    id, name, stage, role_id: 'role-fleet', level: 'MID', email: `${id}@example.org`, stage_entered_at: iso(now - 3 * DAY), due_at: iso(now + due * DAY), sla_status: sla,
  });
  return [
    c('cand-p1', 'Lindo Mabaso', 'OFFER', 'OVERDUE', -2), c('cand-p2', 'Sizwe Gumede', 'INTERVIEW', 'OVERDUE', -1),
    c('cand-p3', 'Nandi Khumalo', 'SCREENING', 'DUE_SOON', 0.2), c('cand-p4', 'Themba Nkosi', 'INTERVIEW', 'DUE_SOON', 0.5),
    c('cand-p5', 'Ayabonga Zulu', 'APPLIED', 'ON_TRACK', 3), c('cand-p6', 'Busi Ngcobo', 'INTERVIEW', 'ON_TRACK', 4),
    c('cand-p7', 'Kwame Mensah', 'APPLIED', 'ON_TRACK', 5), c('cand-p8', 'Lerato Phiri', 'HIRED', 'ON_TRACK', 0),
    c('cand-p9', 'Mpho Dube', 'HIRED', 'ON_TRACK', 0), c('cand-p10', 'Sello Tau', 'NOT_HIRED', 'ON_TRACK', 0),
  ];
}

// ---------------------------------------------------------------- the fixture
type Fx = { flags: FlagsFake | null };
export const test = base.extend<Fx>({
  flags: [
    async ({ context, cognito, modules, hire }, use) => {
      if (ON_DEV) return use(null);
      const m = modules as ModulesFake;
      const fake = new FlagsFake((email) => cognito!.subOf(email), (co) => m.answers[co], hire!);
      for (const who of Object.values(P)) fake.assign(who);
      await fake.install(context);
      await use(fake);
      expect(fake.contractErrors, 'every flags and drafts request matches api/openapi.yaml (REC-14 rule 17)').toEqual([]);
      expect(fake.modelCalls, 'nothing called a model or Ask Batsi\'s chat (AC-9)').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

// ---------------------------------------------------------------- page helpers
export const main = (page: Page): Locator => page.locator('main');
export const norm = (s: string) => s.replace(/[\s  ]+/g, ' ').trim();
/** The "My actions today" list and its rows (kit: div.pp-proposal-list[role=list][aria-label="My actions today"], article.pp-proposal--compact). */
export const actionList = (page: Page): Locator => main(page).getByRole('list', { name: W.actions, exact: true });
export const rows = (page: Page): Locator => actionList(page).getByRole('listitem');
/** One stat by its label (kit: a.pp-stat with span.pp-stat__label). */
export const stat = (page: Page, label: string): Locator => main(page).locator('.pp-stat').filter({ has: page.locator('.pp-stat__label', { hasText: new RegExp(`^\\s*${label}\\s*$`) }) });
/** The Why drawer (desktop): the visible dialog titled "Why Batsi flagged this". */
export const whyDrawer = (page: Page): Locator => page.locator('[role="dialog"]').filter({ visible: true }).filter({ has: page.getByRole('heading', { name: W.why, exact: true }) }).first();
/** A control by its exact visible words, link or button (the kit draws buttons; a link that navigates is as good). */
export const control = (scope: Locator, words: string): Locator => scope.locator('a, button').filter({ hasText: new RegExp(`^\\s*${words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`) });
/** The draft cards of Waiting for you (kit: article.pp-card.pp-proposal). */
export const draftCards = (page: Page): Locator => main(page).locator('.pp-proposal').filter({ hasText: W.suggested });
/** The dt/dd pairs of a dl, in order. */
export async function pairs(dl: Locator): Promise<Array<[string, string]>> {
  return dl.evaluate((el) => {
    const out: Array<[string, string]> = [];
    let k: string | null = null;
    for (const c of [...el.children]) {
      const t = (c.textContent ?? '').replace(/[\s ]+/g, ' ').trim();
      if (c.tagName === 'DT') k = t;
      else if (c.tagName === 'DD' && k !== null) { out.push([k, t]); k = null; }
    }
    return out;
  });
}
/**
 * rec-ui-05.2: the dt/dd pairs of a dl, in order, with each line of a dd on its own: a dd's lines are its child elements and its
 * non-blank text pieces, in order (a dd holding only one div or p wrapper of several elements is read inside that wrapper). Lines are joined by "\n".
 * A dd of one plain line reads exactly as `pairs` reads it.
 */
export async function linePairs(dl: Locator): Promise<Array<[string, string]>> {
  return dl.evaluate((el) => {
    const n = (s: string | null) => (s ?? '').replace(/[\s\u00a0]+/g, ' ').trim();
    const lines = (dd: Element): string[] => {
      let at: Element = dd;
      for (;;) {
        const kids = [...at.childNodes].filter((c) => c.nodeType === Node.ELEMENT_NODE || (c.nodeType === Node.TEXT_NODE && n(c.textContent) !== ''));
        if (kids.length === 1 && kids[0]!.nodeType === Node.ELEMENT_NODE && ['DIV', 'P'].includes((kids[0] as Element).tagName) && (kids[0] as Element).children.length > 1) { at = kids[0] as Element; continue; }
        return kids.map((c) => n(c.textContent)).filter((t) => t !== '');
      }
    };
    const out: Array<[string, string]> = [];
    let k: string | null = null;
    for (const c of [...el.children]) {
      if (c.tagName === 'DT') k = n(c.textContent);
      else if (c.tagName === 'DD' && k !== null) { out.push([k, lines(c).join('\n')]); k = null; }
    }
    return out;
  });
}
/** Every row's parts: mark, title, meta and its control words (kit: pp-agent-mark, pp-proposal__title, pp-proposal__meta, buttons). */
export async function rowParts(page: Page): Promise<Array<{ mark: string; title: string; meta: string; controls: string[] }>> {
  return rows(page).evaluateAll((els) => els.map((el) => {
    const t = (s: Element | null) => (s?.textContent ?? '').replace(/[\s ]+/g, ' ').trim();
    return {
      mark: t(el.querySelector('.pp-agent-mark')),
      title: t(el.querySelector('.pp-proposal__title')),
      meta: t(el.querySelector('.pp-proposal__meta')),
      controls: [...el.querySelectorAll('a, button')].filter((b) => { const r = (b as HTMLElement).getBoundingClientRect(); return r.width > 0 && r.height > 0; })
        .map((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').replace(/[\s ]+/g, ' ').trim()),
    };
  }));
}
