import { pathToFileURL } from 'node:url';
import { httpEvent, runHandler, type PoolUser } from '../rec-14/lambda-harness';
import { AGENT_SECRET, authorizerOf, fileOf, settings, type Caller } from '../rec-04/world';
import { CLOCK, R, candidateRow } from '../rec-15/world';
import { ago, withCandidate, withDecider, withNewVersion, withSetting } from '../rec-15c/world';
import {
  A, B, FAULTS, NOW, P, TABLE, TENANTS, av, interviewsRun, pool as pool15d, poolAsked, world as world15d, type Opts, type Row, type Run, type Tables,
} from '../rec-15d/world';

/**
 * NH-302 step A (the decider line), server side: the world of the two interview reads, GET /v1/candidates/{id}/interviews (scheduleInterview)
 * and GET /v1/interviews/{id} (submitVote). Nothing here is application code; every name is made up.
 *
 * It is REC-15 step D's world (support/rec-15d/world.ts, unchanged: companies A and B with the real Standard pack, REC-04's roles, the fake
 * Naleko sign-in pool with step D's people, their Member rows, a fixed clock NOW) with company A's REJECTION_RULES decider set to HR_OR_HM for
 * every level, and the people and candidates below added.
 *
 * People (sign-in subs in the 36-character UUID form):
 *   hm      Member of A, a manager. Pool given_name "  Zanele ", family_name " Hlophe" (the name is "Zanele Hlophe"), plus an email, a phone,
 *           a `name` attribute and a preferred_username that must never reach an answer. Also a caller (the hiring manager).
 *   hmB     Member of B, a manager. Pool "Bonga Bmanager". For company A: null, and the pool is never asked (company check first).
 *   hmGone  Member of A, not in the pool: null.
 *   hmBlank Member of A, in the pool with no given or family name: null.
 *   p1      Step D's Thandi Mokoena (Member of A): the panel member caller.
 *
 * Candidates (company A, Interview, Fleet controller, level MID unless said, held to version 1 of every setting (settingVersions) unless said; one
 * interview each, SCHEDULED, started 2 hours before NOW,
 * panel p1, criteria snapshot TECH):
 *   cal   hiring manager hm.                                          interview ivCal
 *   calB  hiring manager hmB (another company's person).              interview ivCalB
 *   none  no hiringManagerId.                                         interview ivNone
 *   gone  hiring manager hmGone.                                      interview ivGone
 *   blank hiring manager hmBlank.                                     interview ivBlank
 *   jun   hiring manager hm, level JUNIOR.                            interview ivJun
 *   odd   hiring manager hm, level INTERN (no decider setting).       interview ivOdd
 *   loose hiring manager hm, no settingVersions at all (an older row): it reads the active settings, and a read must not lock it.  ivLoose
 *   bee   company B, hiring manager hmB, panel hmB.                  interview ivBee
 */
export { A, B, P, TABLE, TENANTS, av, ago, interviewsRun, poolAsked, withCandidate, withDecider, withNewVersion, withSetting };
export type { Row, Tables, Run, Opts, Caller };

const uid = (n: number) => `a302${n.toString(16).padStart(4, '0')}-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
export const H = { hm: uid(1), hmB: uid(2), hmGone: uid(3), hmBlank: uid(4) };
/** The decider's name, as the pool holds it trimmed and joined. */
export const HM_NAME = 'Zanele Hlophe';
/** Everything the pool holds about the hiring manager besides the two names: none of it may reach an answer. */
export const HM_OTHER = ['zanele.h@mokoena.test', '+27825550302', 'ZZ Display Hm', 'zz-preferred-hm', 'Bonga', 'Bmanager'];
export const TECH = [{ key: 'technical', label: 'Technical' }, { key: 'communication', label: 'Communication' }];

export const N = {
  cal: 'CAND-302CALAAAAAAAAAAAAAAAA1', calB: 'CAND-302CALBAAAAAAAAAAAAAAA1', none: 'CAND-302NONEAAAAAAAAAAAAAA1', gone: 'CAND-302GONEAAAAAAAAAAAAAA1',
  blank: 'CAND-302BLANKAAAAAAAAAAAAA1', jun: 'CAND-302JUNAAAAAAAAAAAAAAA1', odd: 'CAND-302ODDAAAAAAAAAAAAAAA1', loose: 'CAND-302LOOSEAAAAAAAAAAAAA1', bee: 'CAND-302BEEBBBBBBBBBBBBBBB1',
};
export const IV: Record<keyof typeof N, string> = {
  cal: 'iv-nh302-cal', calB: 'iv-nh302-calb', none: 'iv-nh302-none', gone: 'iv-nh302-gone', blank: 'iv-nh302-blank', jun: 'iv-nh302-jun',
  odd: 'iv-nh302-odd', loose: 'iv-nh302-loose', bee: 'iv-nh302-bee',
};
export const LOCK_V1 = {
  STAGE_CONFIG: 1, SENIORITY_PROFILES: 1, INTERVIEW_TYPES: 1, PANEL_CONFIG: 1, SCORING_WEIGHTS: 1, REJECTION_RULES: 1, APPROVAL_RULES: 1, SLA_THRESHOLDS: 1,
  SENTIMENT_SCALE: 1, EMAIL_TEMPLATES: 1, INTELLIGENCE_RULES: 1,
};

const user = (sub: string, attributes: Record<string, string>, groups: string[] = ['manager']): PoolUser => ({ username: sub, sub, status: 'CONFIRMED', enabled: true, attributes: { sub, ...attributes }, groups });
/** The pool users this card adds to step D's pool. */
export const POOL_ADD: PoolUser[] = [
  user(H.hm, { email: 'zanele.h@mokoena.test', phone_number: '+27825550302', given_name: '  Zanele ', family_name: ' Hlophe', name: 'ZZ Display Hm', preferred_username: 'zz-preferred-hm' }, ['employee', 'manager']),
  user(H.hmB, { email: 'bonga.b@bontle.test', given_name: 'Bonga', family_name: 'Bmanager' }),
  user(H.hmBlank, { email: 'blank.hm@mokoena.test', name: 'ZZ Blank Hm' }),
];
const member = (sub: string, c: string) => av({ pk: `USER#${sub}`, sk: `TENANT#${c}`, tenant_id: c, created_at: '2026-11-01T08:00:00.000Z' });

type Fix = { first: string; last: string; company?: string; hm?: string; level?: string; panel?: string[] };
const FIX: Record<keyof typeof N, Fix> = {
  cal: { first: 'Cal', last: 'Decider', hm: H.hm },
  calB: { first: 'Calb', last: 'Other', hm: H.hmB },
  none: { first: 'Nomanager', last: 'Person' },
  gone: { first: 'Gone', last: 'Manager', hm: H.hmGone },
  blank: { first: 'Blank', last: 'Manager', hm: H.hmBlank },
  jun: { first: 'Junior', last: 'Decider', hm: H.hm, level: 'JUNIOR' },
  odd: { first: 'Odd', last: 'Level', hm: H.hm, level: 'INTERN' },
  loose: { first: 'Loose', last: 'Row', hm: H.hm },
  bee: { first: 'Bee', last: 'Bcand', company: B, hm: H.hmB, panel: [H.hmB] },
};

function interviewOf(cand: string, iv: string, company: string, panel: string[]): Row {
  return av({
    PK: `CANDIDATE#${cand}`, SK: `INTERVIEW#${iv}`, interviewId: iv, candidateId: cand, tenant_id: company, tenantId: company, interviewType: 'TECHNICAL',
    status: 'SCHEDULED', scheduledAt: ago(2), panelMemberIds: panel, votesRequired: panel.length, createdAt: ago(30), criteria_snapshot: TECH,
  });
}
/** The stored rows of this card's candidates. */
export function rows302(): Row[] {
  const out: Row[] = [];
  for (const k of Object.keys(N) as (keyof typeof N)[]) {
    const f = FIX[k];
    const company = f.company ?? A;
    const row = candidateRow(N[k], {
      first: f.first, last: f.last, company, stage: 'INTERVIEW', role: company === A ? R.fleet : R.b, hm: f.hm ?? 'unused', level: f.level ?? 'MID', entered: 20,
      extra: k === 'loose' ? {} : { settingVersions: LOCK_V1 },
    });
    if (!f.hm) delete row['hiringManagerId'];
    out.push(row, interviewOf(N[k], IV[k], company, f.panel ?? [P.p1]));
  }
  return out;
}

/** Step D's world, A's decider HR_OR_HM for every level, and the rows and people above. */
export function world(): Tables {
  const t = withDecider(world15d(), 'HR_OR_HM');
  t[TABLE.state] = [...(t[TABLE.state] ?? []), ...rows302()];
  t[TENANTS] = [...(t[TENANTS] ?? []), member(H.hm, A), member(H.hmB, B), member(H.hmGone, A), member(H.hmBlank, A)];
  return t;
}

// ---------------------------------------------------------------- callers and runs

const person = (name: string, groups: string[], sub: string, company?: 'A' | 'B'): Caller => ({ name, groups, sub, ...(company ? { company } : {}) } as Caller);
export const WHO = {
  hm: person('Hiring manager Zanele (manager)', ['employee', 'manager'], H.hm),
  p1: person('Panel member Thandi (employee)', ['employee'], P.p1),
  hmB: person('Company B hiring manager on B\'s panel', ['employee', 'manager'], H.hmB, 'B'),
};

/** The pool runs get: step D's pool and this card's people. */
export const pool = (): PoolUser[] => [...pool15d(), ...POOL_ADD];

/**
 * One route against this world's pool, at NOW. It is step D's runD with the pool widened: runD itself passes step D's pool, so this file
 * passes a wider one through the same harness.
 */
export function run302(handler: string, route: string, who: Caller, id: string, t: Tables, o: Opts & { env?: Record<string, string | undefined> } = {}): Run {
  const [method, template] = route.split(' ') as [string, string];
  const path = template.replace('{id}', encodeURIComponent(id));
  const event = httpEvent({ authorizer: authorizerOf(who, o.claims ?? {}), path: { id }, query: o.query, headers: o.headers, body: o.body });
  event.routeKey = route;
  event.rawPath = path;
  event.requestContext.routeKey = route;
  event.requestContext.http.method = method;
  event.requestContext.http.path = path;
  const preload = [`--import=${pathToFileURL(CLOCK).href}`, ...(o.faults ? [`--import=${pathToFileURL(FAULTS).href}`] : [])].join(' ');
  return runHandler(fileOf(handler), event, {
    tables: t, secrets: { [AGENT_SECRET]: { AWSCURRENT: 'nh302-agent-key' } }, cognito: { users: pool() },
    env: {
      ...settings({ ROLES_TABLE_NAME: 'talent-flow-roles' }), NODE_OPTIONS: preload, REC15_NOW: NOW,
      ...(o.legacy ? { LEGACY_TENANT_ID: o.legacy } : {}), ...(o.faults ? { REC15D_FAULTS: JSON.stringify(o.faults) } : {}), ...(o.env ?? {}),
    },
  });
}
export const LIST = 'GET /v1/candidates/{id}/interviews';
export const ONE = 'GET /v1/interviews/{id}';
/** GET /v1/candidates/{id}/interviews as `who`. */
export const listRun = (who: Caller, cand: string, t: Tables, o: Opts = {}) => run302('scheduleInterview', LIST, who, cand, t, o);
/** GET /v1/interviews/{id} as `who`. */
export const oneRun = (who: Caller, iv: string, t: Tables, o: Opts = {}) => run302('submitVote', ONE, who, iv, t, o);
