import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileOf } from '../rec-04/world';
import { R } from '../rec-04/roles';
import { interviewRow, seedRow, voteRow, withNewVersion, withSetting } from '../rec-09/world';
import { validates } from '../rec-ui-06.1/engine';
import {
  A, B, H, P, PANEL, SUB, TABLE, MARK, VOTER_NAME, OWER_NAME, av, bodyOf, eventOf, evaluate, plain, rowsOf, runHandler, say, statusOf,
  type Row, type Run, type Tables,
} from '../ask-rec-02/harness';
import { M, askAs, screenAs, claimsOf, world as world305 } from '../nh-305/world';

/**
 * NH-363 (spec onboarding-cards/specs/NH-363.md): the tiles route stops giving a hiring manager who may not decide the vote flags and the
 * score number. Test support only, no application code.
 *
 * The runs and the fake AWS are ASK-REC-02's (support/ask-rec-02/harness.ts, unchanged); the world is NH-305's (REC-09's companies A and B,
 * REC-04's roles and callers, ASK-REC-02's planted panel names, NH-305's hiring manager callers), all imported, none edited. This file adds
 * this card's candidates, the company-made rules of AC-4a and AC-5, and the level deciders.
 *
 * Who is who:
 *   - M (NH-305's M.hm): hmA, a hiring manager only (groups ['manager']), the hiring manager of every A candidate below.
 *   - Rc (ASK-REC-02's WHO.r1): a Recruiter of A.
 *   - MB (NH-305's M.hmB): company B's hiring manager, of KB.
 *
 * Candidates (all in Interview, 240 hours (10 days) in the stage so the stage-time flag RULE-SLA-001 fires, created 241 hours ago and never heard from
 * since so the quiet flag fires, final score 4.6 so it is RULE-QUIETSTRONG-001, evaluation result FAILED, one completed Technical with a
 * Strong no and a Strong yes so the panel is split, strong_no_count 1):
 *   K1  JUNIOR (decider HR_ONLY in the deciders below). Strong no by the planted voter (ASK-REC-02's PANEL.voter, "Zzvoter Strongnoname").
 *   K2  SENIOR (decider HR_OR_HM). Strong no by the planted ower (PANEL.ower, "Zzower Feedbackname"); Strong yes by the voter.
 *   K3, K4, K5  JUNIOR. Strong no by p1, Strong yes by p2 (A's panel people).
 *   KH  MID, Hired (AC-6 only): the same votes as K3.
 *   KB  company B, B's hiring manager, JUNIOR, the same shape (votes by pB and p1).
 */
export { A, B, H, P, PANEL, SUB, TABLE, MARK, VOTER_NAME, OWER_NAME, M, av, bodyOf, plain, rowsOf, say, statusOf, claimsOf, askAs, screenAs };
export type { Row, Run, Tables };

export const N = {
  k1: 'CAND-63NH363KONEAAAAAAAAAA1', k2: 'CAND-63NH363KTWOAAAAAAAAAA1', k3: 'CAND-63NH363KTHREEAAAAAAAA1', k4: 'CAND-63NH363KFOURAAAAAAAAA1',
  k5: 'CAND-63NH363KFIVEAAAAAAAAA1', kh: 'CAND-63NH363KHIREDAAAAAAAA1', kb: 'CAND-63NH363KBBBBBBBBBBBBB1',
} as const;
/** Every A candidate of this card, in the order the rule engine is run on them. */
export const A_CANDS = [N.k1, N.k2, N.k3, N.k4, N.k5, N.kh];
export const LEVEL: Record<string, string> = { [N.k1]: 'JUNIOR', [N.k2]: 'SENIOR', [N.k3]: 'JUNIOR', [N.k4]: 'JUNIOR', [N.k5]: 'JUNIOR', [N.kh]: 'MID', [N.kb]: 'JUNIOR' };
/** The final score every candidate carries, and the Score pill it makes ("4.6%"). */
export const SCORE = 4.6;
export const SCORE_PILL = `${SCORE}%`;
/** The two default vote flags. */
export const VOTE_IDS = ['RULE-STRONGNO-001', 'RULE-PANEL-001'];
/** The vote-result signals (spec finding 8a) and the score-number signals (rule 3). */
export const VOTE_SIGNALS = ['STRONG_NO_COUNT', 'PANEL_SPLIT_FLAG', 'PANEL_CONSENSUS', 'EVALUATION_RESULT'];
export const SCORE_SIGNALS = ['FINAL_SCORE', 'CANDIDATE_RISK_SCORE'];

type Spec = { id: string; first: string; last: string; level: string; stage?: string; company?: string; hm?: string; role?: string; no: string; yes: string };
const SPECS: Spec[] = [
  { id: N.k1, first: 'Kone', last: 'Juniorperson', level: 'JUNIOR', no: PANEL.voter, yes: PANEL.ower },
  { id: N.k2, first: 'Ktwo', last: 'Seniorperson', level: 'SENIOR', no: PANEL.ower, yes: PANEL.voter },
  { id: N.k3, first: 'Kthree', last: 'Juniorperson', level: 'JUNIOR', no: P.p1, yes: P.p2 },
  { id: N.k4, first: 'Kfour', last: 'Juniorperson', level: 'JUNIOR', no: P.p1, yes: P.p2 },
  { id: N.k5, first: 'Kfive', last: 'Juniorperson', level: 'JUNIOR', no: P.p1, yes: P.p2 },
  { id: N.kh, first: 'Khired', last: 'Midperson', level: 'MID', stage: 'HIRED', no: P.p1, yes: P.p2 },
  { id: N.kb, first: 'Kbee', last: 'Bcompanyperson', level: 'JUNIOR', company: B, hm: SUB.hmB, role: 'role-b-0001', no: P.pB, yes: P.p1 },
];
export const NAME: Record<string, string> = Object.fromEntries(SPECS.map((s) => [s.id, `${s.first} ${s.last}`]));
export const ivOf = (cand: string) => `iv-nh363-${cand.slice(-14, -1).toLowerCase()}`;

function rowsOfSpec(s: Spec): Row[] {
  const company = s.company ?? A;
  const iv = ivOf(s.id);
  return [
    seedRow(s.id, s.first, s.last, s.stage ?? 'INTERVIEW', 240, {
      company, hm: s.hm ?? SUB.hmA, role: s.role ?? R.fleet, sla: 'BREACHED',
      extra: { positionLevel: s.level, strong_no_count: 1, finalScore: SCORE, evaluationResult: 'FAILED' },
    }),
    interviewRow({ id: iv, cand: s.id, at: H(-60), type: 'TECHNICAL', status: 'COMPLETED', panel: [s.no, s.yes], company }),
    voteRow(s.id, iv, s.no, { rating: 'STRONG_NO', company, at: H(-50) }),
    voteRow(s.id, iv, s.yes, { rating: 'STRONG_YES', company, at: H(-49) }),
  ];
}

/** Company `company`'s level deciders (REJECTION_RULES.decider) set level by level; levels not named keep their value. */
export const withDeciders = (t: Tables, company: string, deciders: Record<string, 'HR_ONLY' | 'HR_OR_HM'>) =>
  withSetting(t, company, 'REJECTION_RULES', (d: any) => ({ ...d, decider: { ...d.decider, ...deciders } }));
/** The deciders of the main world: JUNIOR HR_ONLY (K1, K3, K4, K5), SENIOR HR_OR_HM (K2), MID HR_OR_HM (KH); B's JUNIOR HR_ONLY too. */
export const MAIN_DECIDERS = { JUNIOR: 'HR_ONLY', SENIOR: 'HR_OR_HM', MID: 'HR_OR_HM' } as const;

let made: Tables | undefined;
/** NH-305's world with this card's candidates, A's deciders as MAIN_DECIDERS, B's JUNIOR at HR_ONLY. No rule engine run yet. */
export function plainWorld(): Tables {
  if (!made) {
    let t = world305();
    t[TABLE.state] = [...(t[TABLE.state] ?? []), ...SPECS.flatMap(rowsOfSpec)];
    t = withDeciders(t, A, { ...MAIN_DECIDERS });
    t = withDeciders(t, B, { JUNIOR: 'HR_ONLY' });
    made = t;
  }
  return structuredClone(made);
}

/** The rule engine run once on `ids` (A's and B's), so each has a snapshot and its notifications. Throws when the run fails. */
export function evaluated(t: Tables, ids: string[] = [...A_CANDS, N.kb]): Tables {
  const r = evaluate(t, ids);
  if (r.error) throw new Error(`the rule engine run failed: ${r.error.name}: ${r.error.message}`);
  return r.tables;
}

let mainCache: Tables | undefined;
/** The main world after one rule engine run on every candidate of this card (the Standard pack only). */
export function mainWorld(): Tables {
  mainCache ??= evaluated(plainWorld());
  return structuredClone(mainCache);
}

// ---------------------------------------------------------------- company-made rules (AC-4a, AC-5)

const made_ = (id: string, conditions: Record<string, unknown>[]) => ({ id, name: `Our ${id.slice(5, -4).toLowerCase()} rule`, enabled: true, severity: 'MEDIUM', targetRoles: ['HIRING_MANAGER'], conditions, action: { type: 'NOTIFY', cooldown: 24 } });
/** Four company-made rules that read vote results (AC-4a); every one holds for K1 and K2. */
export const VOTE_RULES = [
  made_('RULE-MYVOTE-001', [{ signal: 'STRONG_NO_COUNT', operator: 'greaterThan', value: 0 }]),
  made_('RULE-MYSPLIT-001', [{ signal: 'PANEL_SPLIT_FLAG', operator: 'equals', value: true }]),
  made_('RULE-MYCONS-001', [{ signal: 'PANEL_CONSENSUS', path: 'label', operator: 'equals', value: 'LOW' }]),
  made_('RULE-MYEVAL-001', [{ signal: 'EVALUATION_RESULT', operator: 'equals', value: 'FAILED' }]),
];
/** A company-made rule that reads a vote result next to a signal that is not one (cut too: any condition on a vote signal). */
export const MIXED_RULE = made_('RULE-MYMIX-001', [{ signal: 'CANDIDATE_STAGE', operator: 'equals', value: 'INTERVIEW' }, { signal: 'STRONG_NO_COUNT', operator: 'greaterThanOrEqual', value: 1 }]);
/** Two company-made rules on a score number (AC-5): their tiles stay, the number goes. */
export const SCORE_RULES = [
  made_('RULE-MYSCORE-001', [{ signal: 'FINAL_SCORE', operator: 'greaterThanOrEqual', value: 1 }]),
  made_('RULE-MYRISK-001', [{ signal: 'CANDIDATE_RISK_SCORE', operator: 'greaterThanOrEqual', value: 0 }]),
];
export const VOTE_RULE_IDS = [...VOTE_RULES, MIXED_RULE].map((r) => r.id);
export const SCORE_RULE_IDS = SCORE_RULES.map((r) => r.id);

/** A's active INTELLIGENCE_RULES data in world `t`. */
export function activeRules(t: Tables, company = A): any {
  const row = rowsOf(t, TABLE.config).find((r) => r['PK'] === `TENANT#${company}` && String(r['SK']).startsWith('CONFIG#INTELLIGENCE_RULES#') && r['isActive'] === true);
  return row?.['data'];
}
/** A new active INTELLIGENCE_RULES version for A: the Standard pack plus `extra`. Throws when the real save check would refuse the data. */
export function withCompanyRules(t: Tables, extra: unknown[], change: (rules: any[]) => any[] = (x) => x): Tables {
  const data = { ...activeRules(t), rules: change([...(activeRules(t)?.rules ?? []), ...structuredClone(extra)]) };
  if (!validates(data)) throw new Error('the real save check (recruitment-settings.mjs validate, ruleOk) refuses these rules');
  return withNewVersion(t, A, 'INTELLIGENCE_RULES', () => data).t;
}

let customCache: Tables | undefined;
/** The main world with A's rules plus the five vote rules and the two score rules, the rule engine run once after the save. */
export function customWorld(): Tables {
  customCache ??= evaluated(withCompanyRules(plainWorld(), [...VOTE_RULES, MIXED_RULE, ...SCORE_RULES]));
  return structuredClone(customCache);
}

// ---------------------------------------------------------------- runs

/** GET /v1/intelligence/tiles as `w` (a caller), with an optional query and headers. */
export function tilesAs(w: any, t: Tables, o: { query?: Record<string, string>; headers?: Record<string, string> } = {}): Run {
  const event = eventOf(w, 'GET /v1/intelligence/tiles', { ...(o.query ? { query: o.query } : {}) });
  if (o.headers) event.headers = { ...(event.headers ?? {}), ...o.headers };
  return runHandler(fileOf('getIntelligenceTiles'), event, { tables: t });
}
/** GET /v1/candidates/{id} (the record) as `w`. */
export const recordAs = (w: any, id: string, t: Tables): Run => runHandler(fileOf('getCandidate'), eventOf(w, 'GET /v1/candidates/{id}', { path: { id } }), { tables: t });

/** The tiles of an answer (200 asserted by the caller). */
export const tilesIn = (r: Run): any[] => ((bodyOf(r)?.tiles ?? []) as any[]);
export const of = (r: Run, cand: string) => tilesIn(r).filter((x) => x?.entityId === cand);
export const rulesOf = (r: Run, cand: string) => of(r, cand).map((x) => x.ruleId).sort();

// ---------------------------------------------------------------- what develop answers (recorded, AC-3 and AC-11)

/**
 * The answers and AWS call lists of develop f4f629e on these worlds, recorded once by running develop's handler (kit:
 * onboarding-cards/nh-363/record-develop.spec.ts.txt), never by the build. Keys: `${world}:${caller}`.
 */
export const EXPECTED: { recorded_on: string; bodies: Record<string, unknown>; calls: Record<string, string[]> } =
  JSON.parse(readFileSync(join(__dirname, 'expected-develop.json'), 'utf8'));

/** A run's AWS calls (service, operation and table), sorted: the kind and the count, not the order. */
export function awsCallList(r: Run): string[] {
  // Child lock nh-570: the second own-rows read (the VOTE# prefix, NH-570) is the other half of develop's one read of the candidate's rows, so it is not counted again.
  return r.calls.filter((c: any) => c.service !== 'log' && c.service !== 'console' && !(c.op === 'Query' && c.input?.ExpressionAttributeValues?.[':sk']?.S === 'VOTE#' && String(c.input?.ExpressionAttributeValues?.[':pk']?.S).startsWith('CANDIDATE#')))
    .map((c: any) => `${c.service} ${c.op ?? ''} ${c.table ?? c.input?.TableName ?? c.FunctionName ?? ''}`.trim()).sort();
}

// ---------------------------------------------------------------- world changes

/** Candidate `id`'s SAGA row changed (a key set to undefined is removed). */
export function withSaga(t: Tables, id: string, change: Record<string, unknown>): Tables {
  const out = structuredClone(t);
  out[TABLE.state] = (out[TABLE.state] ?? []).map((r) => {
    if (r['PK']?.['S'] !== `CANDIDATE#${id}` || r['SK']?.['S'] !== 'SAGA') return r;
    const m: Record<string, any> = { ...plain(r), ...change };
    for (const [k, v] of Object.entries(change)) if (v === undefined) delete m[k];
    return av(m);
  });
  return out;
}
/** The active version number of company `company`'s setting `type`. */
export function activeVersion(t: Tables, company: string, type: string): number {
  const row = rowsOf(t, TABLE.config).find((r) => r['PK'] === `TENANT#${company}` && String(r['SK']).startsWith(`CONFIG#${type}#`) && r['isActive'] === true);
  if (!row) throw new Error(`company ${company} has no active ${type}`);
  return Number(row['version']);
}
/** A new active REJECTION_RULES version for `company` with these level deciders (the old version stays, no longer active). */
export const withNewDeciderVersion = (t: Tables, company: string, deciders: Record<string, 'HR_ONLY' | 'HR_OR_HM'>) =>
  withNewVersion(t, company, 'REJECTION_RULES', (d: any) => ({ ...d, decider: { ...d.decider, ...deciders } })).t;
