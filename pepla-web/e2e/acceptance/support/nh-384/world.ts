import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { R } from '../rec-04/roles';
import { interviewRow, seedRow } from '../rec-09/world';
import {
  A, B, H, P, SUB, TABLE, M, av, bodyOf, plain, rowsOf, statusOf, withDeciders, withNewDeciderVersion, withSaga, activeVersion, plainWorld, recordAs, awsCallList,
  type Row, type Run, type Tables,
} from '../nh-363/world';

/**
 * NH-384 (spec onboarding-cards/specs/NH-384.md): the record (GET /v1/candidates/{id}, lambda getCandidate) stops sending a hiring manager who may
 * not decide the vote count, who decided, the reason, the panel result and the score. Test support only, no application code.
 *
 * The runs, the fake AWS and the world are NH-363's (support/nh-363/world.ts, imported and not edited: ASK-REC-02's fake AWS over NH-305's world
 * with its deciders); this file adds this card's candidates. Company A's deciders (nh-363's MAIN_DECIDERS): JUNIOR HR_ONLY, SENIOR and MID HR_OR_HM;
 * company B's JUNIOR HR_ONLY.
 *
 * Callers: Rc = a Recruiter of A (WHO.r1); M = hmA, a hiring manager only, the hiring manager of every A candidate below; MB = B's hiring manager;
 * PM = a panel member (an employee) of K1 and K2.
 *
 * Candidates, every one carrying (when it says so) the seven stored fields below. A candidate is "cut" for M when its level's decider is HR_ONLY:
 *   K1  Interview, JUNIOR (HR_ONLY: cut)          K2  Interview, SENIOR (HR_OR_HM: kept)
 *   KH1 Hired, MID (HR_OR_HM: kept)               KH2 Hired, JUNIOR (HR_ONLY: cut)
 *   KN1 Not hired, SENIOR (HR_OR_HM: kept)        KN2 Not hired, JUNIOR (HR_ONLY: cut)
 *   KA1 Interview, SENIOR, and KA2 Interview, JUNIOR: none of the seven stored fields (AC-9)
 *   KB  company B's, JUNIOR, B's hiring manager's, the seven fields
 */
export { A, B, H, P, SUB, TABLE, M, av, bodyOf, plain, rowsOf, statusOf, withDeciders, withNewDeciderVersion, withSaga, activeVersion, awsCallList, recordAs };
export type { Row, Run, Tables };

export const N = {
  k1: 'CAND-84NH384KONEAAAAAAAAAA1', k2: 'CAND-84NH384KTWOAAAAAAAAAA1', kh1: 'CAND-84NH384KHIREDONEAAAAA1', kh2: 'CAND-84NH384KHIREDTWOAAAAA1',
  kn1: 'CAND-84NH384KNOTONEAAAAAAA1', kn2: 'CAND-84NH384KNOTTWOAAAAAAA1', ka1: 'CAND-84NH384KABSONEAAAAAAA1', ka2: 'CAND-84NH384KABSTWOAAAAAAA1',
  kb: 'CAND-84NH384KBBBBBBBBBBBBB1',
} as const;
export const ALL = Object.values(N);
export const A_CANDS = [N.k1, N.k2, N.kh1, N.kh2, N.kn1, N.kn2, N.ka1, N.ka2];
/** The candidates M may not decide in the main world (HR_ONLY levels), the ones M may, and the ones with no stored fields. */
export const CUT = [N.k1, N.kh2, N.kn2];
export const KEPT = [N.k2, N.kh1, N.kn1];
export const LEVEL: Record<string, string> = { [N.k1]: 'JUNIOR', [N.k2]: 'SENIOR', [N.kh1]: 'MID', [N.kh2]: 'JUNIOR', [N.kn1]: 'SENIOR', [N.kn2]: 'JUNIOR', [N.ka1]: 'SENIOR', [N.ka2]: 'JUNIOR', [N.kb]: 'JUNIOR' };

/** The seven stored fields that the cut covers, planted so a hit names its source; and the two stage fields that stay. */
export const PLANTED = { decidedBy: 'sub-zz-nh384-decider-person', reasonCode: 'ZZ_NH384_REASON_CODE', result: 'ZZ_NH384_RESULT', score: 4.7321, count: 2 };
export const CUT_KEYS = ['strong_no_count', 'reason_code', 'decided_by', 'evaluationResult', 'finalScore'] as const;
export const STAGE_KEYS = ['stage_before_not_hired', 'legacy_stage'] as const;
export const SEVEN = [...CUT_KEYS, ...STAGE_KEYS];
const STORED = {
  strong_no_count: PLANTED.count, reason_code: PLANTED.reasonCode, decided_by: PLANTED.decidedBy, stage_before_not_hired: 'INTERVIEW', legacy_stage: 'PANEL_INTERVIEW',
  evaluationResult: PLANTED.result, finalScore: PLANTED.score,
};

type Spec = { id: string; first: string; last: string; stage: string; fields: boolean; company?: string; hm?: string; role?: string; panel?: boolean };
const SPECS: Spec[] = [
  { id: N.k1, first: 'Kone', last: 'Juniorperson', stage: 'INTERVIEW', fields: true, panel: true },
  { id: N.k2, first: 'Ktwo', last: 'Seniorperson', stage: 'INTERVIEW', fields: true, panel: true },
  { id: N.kh1, first: 'Khone', last: 'Hiredmid', stage: 'HIRED', fields: true },
  { id: N.kh2, first: 'Khtwo', last: 'Hiredjunior', stage: 'HIRED', fields: true },
  { id: N.kn1, first: 'Knone', last: 'Notsenior', stage: 'NOT_HIRED', fields: true },
  { id: N.kn2, first: 'Kntwo', last: 'Notjunior', stage: 'NOT_HIRED', fields: true },
  { id: N.ka1, first: 'Kaone', last: 'Absentsenior', stage: 'INTERVIEW', fields: false },
  { id: N.ka2, first: 'Katwo', last: 'Absentjunior', stage: 'INTERVIEW', fields: false },
  { id: N.kb, first: 'Kbee', last: 'Bcompanyperson', stage: 'INTERVIEW', fields: true, company: B, hm: SUB.hmB, role: 'role-b-0001' },
];
export const ivOf = (cand: string) => `iv-nh384-${cand.slice(-14, -1).toLowerCase()}`;

function rowsOfSpec(s: Spec): Row[] {
  const company = s.company ?? A;
  const rows: Row[] = [seedRow(s.id, s.first, s.last, s.stage, 240, {
    company, hm: s.hm ?? SUB.hmA, role: s.role ?? R.fleet, extra: { positionLevel: LEVEL[s.id], ...(s.fields ? STORED : {}) },
  })];
  if (s.panel) rows.push(interviewRow({ id: ivOf(s.id), cand: s.id, at: H(-60), type: 'TECHNICAL', status: 'COMPLETED', panel: [P.p1, P.p2], company }));
  return rows;
}

/** A panel member (an employee, not a manager, not HR) of K1 and K2. */
export const PM = { name: 'Panel member of K1 and K2 (employee)', groups: ['employee'], sub: P.p1 };

let made: Tables | undefined;
/** NH-363's world (deciders: JUNIOR HR_ONLY, SENIOR and MID HR_OR_HM; B's JUNIOR HR_ONLY) with this card's candidates added. */
export function world(): Tables {
  if (!made) {
    const t = plainWorld();
    t[TABLE.state] = [...(t[TABLE.state] ?? []), ...SPECS.flatMap(rowsOfSpec)];
    made = t;
  }
  return structuredClone(made);
}

/** What develop 02089c3's getCandidate answered on these worlds (recorded, never from a build): key `${world}:${caller}:${candidate}`. */
export const EXPECTED: { recorded_on: string; bodies: Record<string, any>; calls: Record<string, string[]> } =
  JSON.parse(readFileSync(join(__dirname, 'expected-develop.json'), 'utf8'));

/** A body without the five keys the cut covers. */
export function withoutCut(body: Record<string, any>): Record<string, any> {
  const out = { ...body };
  for (const k of CUT_KEYS) delete out[k];
  return out;
}
/** Every key name that appears anywhere in a value (objects and arrays, any depth). */
export function keysAnywhere(v: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => keysAnywhere(x, into));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { into.add(k); keysAnywhere(x, into); }
  return into;
}
/** How many view rows (REC-08) the world holds for candidate `id`. */
export function viewRows(r: Run, id: string): number {
  return rowsOf(r.tables, TABLE.state).filter((x) => String(x['PK']).endsWith(`#VIEWS#${id}`) && String(x['SK']).startsWith('CANDIDATE_VIEWED#')).length;
}
