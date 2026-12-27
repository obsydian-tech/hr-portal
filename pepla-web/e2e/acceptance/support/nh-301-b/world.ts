import type { BrowserContext, Page, Route } from '@playwright/test';
import { ON_DEV, expect, type SignInPage } from '../fixtures';
import type { CognitoFake } from '../cognito-fake';
import type { ModulesFake } from '../mod-02/modules-fake';
import { PASSWORD, WHO, contract, iso, test as base, type Cand, type Co, type HireFake, type Role, type Stage, type Who } from '../rec-ui/harness';
import { RecordFake } from '../rec-ui-02/record';

/**
 * NH-301 step B · The hiring manager's page `/hire/mine` and the record at `/hire/mine/candidates/{id}`: the people, the words and the fake
 * API of rec-ui lock nh-301.1 (nh-301-page.spec.ts). Spec: onboarding-cards/specs/NH-301.md (rules B1 to B11, AC-1 to AC-13, D-301.1 to .16),
 * its checks NH-301-spec-check.md (F-1 to F-8) and -r2. Where the spec is silent, cards/nh-301.1.md says what these tests take (T-301.B1 up).
 *
 * The fake answers as the merged server does on develop a1936b8 for a caller whose only group is `manager` (and for the other callers of
 * these tests), on top of the harness's own fake (support/rec-ui/harness.ts, which this file does not change). It is installed after the
 * harness's route, so it answers first; a request from a Recruiter goes on to the harness's fake untouched (`route.fallback()`).
 *   GET /v1/feedback-due   (lambda/submitVote/feedback-due.mjs) the caller's own rows only, `{ items, more }`.
 *   GET /v1/candidates     (candidate-list.mjs) a manager gets only the rows whose hiring manager is them, in their company; `mine=true` changes
 *        nothing for them; `awaiting_decision=true` keeps a row only at Interview, with every required interview done, no Not hired waiting
 *        and the decision decider HR_OR_HM (rule A1); any other value is 400 INVALID_FIELD. At most `pageSize` rows come back, then a `nextToken`.
 *        `counts` are worked out before the filters, as the real list does. Rows are the harness's `candRow` (checked against the file).
 *   GET /v1/candidates/{id} (getCandidate) the hiring manager's own candidate is 200 with the flags the test gives; a candidate whose
 *        interview panel holds the caller is 200 with `can_move` and `can_decide` false (the panel view, D-301.16); any other candidate, another
 *        company's and an unknown id the same 404 `{ error: 'Not found' }`. The answer is the record fake's `recordOf` (checked against the file).
 *   GET /v1/candidates/{id}/interviews, /events, /scores, GET /v1/intelligence/tiles, GET /v1/roles/options, GET /v1/roles (the caller's own
 *        roles, as roles-read.mjs), GET /v1/interviews/{id} (the feedback page); GET /v1/offers... is 403 for a manager (PR 578 N-1).
 * Every request the manager's browser makes to these routes is recorded in `calls`. A route nobody here knows is 404 and noted in `unknown`.
 * Nothing here calls Bedrock or any paid AI.
 */

// ---------------------------------------------------------------- the words (spec "The words": every line from the kit, Group B, 6 Dec or D-301.6 to .8)
export const MW = {
  title: 'My hiring dashboard',
  /** The sidebar group and entry (kit sidebar). */
  hire: 'Hire',
  entry: 'My candidates',
  hello: (first: string, n: number) => `Hello, ${first}. You have ${n} active candidate${n === 1 ? '' : 's'}.`,
  tabs: ['My tasks', 'My candidates', 'Decisions'] as const,
  tasksHeading: 'My tasks',
  things: (n: number) => (n === 1 ? '1 thing needs you' : `${n} things need you`),
  taskTitle: (first: string, last: string) => `Interview feedback: ${first} ${last}`,
  capture: 'Capture feedback',
  decisionsHeading: 'Your candidates waiting for a decision',
  empty: 'No one yet',
  tasksFailed: 'My tasks could not be loaded.',
  candidatesFailed: 'Candidates could not be loaded.',
  tryAgain: 'Try again',
  refused: "This account can't use Naleko People yet. Ask your HR team.",
  notFound: 'This candidate could not be found.',
} as const;

// ---------------------------------------------------------------- the people
const SUNBIRD = 'sunbird-bakery.co.za';
const who = (email: string, given: string, family: string, groups: string[], company: Co, lands: Who['lands'] = null): Who => ({
  email: `${email}@${SUNBIRD}`, givenName: given, familyName: family, groups, password: PASSWORD, company, lands, full: `${given} ${family}`,
});
export const MGR = {
  /** A hiring manager and nothing else (the dev `manager` login: groups ["manager"]). */
  a: who('sipho.ndlovu', 'Sipho', 'Ndlovu', ['manager'], 'A'),
  /** Another hiring manager of company A, with candidates of their own. */
  other: who('farai.chikwanha', 'Farai', 'Chikwanha', ['manager'], 'A'),
  /** A hiring manager of company B, with candidates of their own. */
  b: who('lindiwe.peters', 'Lindiwe', 'Peters', ['manager'], 'B'),
  /** The harness's hiring manager, who also holds the Recruitment tick (not HR): the tick changes nothing for the page. */
  tick: WHO.managerA,
  /** A hiring manager who is also an employee, HR or an admin: today's first page stays (D-301.2). */
  employee: who('thabo.mokoena', 'Thabo', 'Mokoena', ['manager', 'employee'], 'A', '/start'),
  recruiter: who('farai.dube', 'Farai', 'Dube', ['hr_staff', 'perm-recruitment', 'manager'], 'A', '/hr'),
  hr: who('nomsa.zwane', 'Nomsa', 'Zwane', ['hr_staff', 'manager'], 'A', '/hr'),
  admin: who('anele.dlamini', 'Anele', 'Dlamini', ['admin', 'manager'], 'A', '/admin/ask-batsi'),
  /** Nothing but a guest, and a person in no group: refused at sign-in as today. */
  guestOnly: who('gift.mazibuko', 'Gift', 'Mazibuko', ['guest'], 'A'),
} as const;
const EVERYONE: Who[] = [...Object.values(MGR), WHO.recruiterA, WHO.recruiterB, WHO.employeeA, WHO.hrNoTickA, WHO.adminA];

// ---------------------------------------------------------------- the data
export const DAY = 86_400_000;

/** What a test sets on one candidate beyond the harness's `Cand`. */
export type Extra = {
  /** Who is the hiring manager (email), and who sits on a panel (emails). */
  hm: string; panel?: string[];
  /** The decision decider (rule A1): HR_OR_HM unless this says otherwise. */
  decider?: 'HR_OR_HM' | 'HR_ONLY';
  can_move?: boolean; can_decide?: boolean;
  /** Interview rows of the record's Interviews tab. */
  interviews?: Array<{ id: string; type: string; status: 'SCHEDULED' | 'COMPLETED'; at: string; own?: boolean; guest?: boolean }>;
};
export type Task = { interview_id: string; candidate_first: string | null; candidate_last: string | null; role_title: string | null; type: string | null; at: string | null; due_at: string | null };

export type MCall = { method: string; path: string; query: Record<string, string>; email: string | null; status: number };

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, idempotency-key',
  'access-control-allow-methods': 'GET, POST, PUT, OPTIONS',
};
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;
const FAMILY = /\/v1\/(feedback-due|candidates|roles|offers|intelligence|interviews)(\/|$)/;

function subOfBearer(authorization: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(authorization.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch { return null; }
}

export class ManagerFake {
  readonly calls: MCall[] = [];
  readonly contractErrors: string[] = [];
  readonly unknown: string[] = [];
  readonly extra = new Map<string, Extra>();
  /** What `GET /v1/feedback-due` answers for a person (email). */
  readonly tasks = new Map<string, Task[]>();
  /** How many rows one page holds (the real server cuts a page at its own limit). */
  pageSize = 3;
  /** A route answers this instead, once (a failure test); `status` 0 drops the connection. */
  private readonly refusals: Array<{ method: string; path: RegExp; status: number; once: boolean; when?: (q: Record<string, string>) => boolean }> = [];
  private readonly emails = new Map<string, Who>();
  private readonly recorder: RecordFake;
  private nextRole = 1;

  constructor(private readonly hire: HireFake, private readonly subOf: (email: string) => string | undefined, private readonly modulesOf: (co: Co) => string[], readonly now: number) {
    this.recorder = new RecordFake(hire, subOf, modulesOf);
  }

  assign(w: Who): void { this.emails.set(w.email.toLowerCase(), w); }
  refuse(method: string, path: RegExp, status: number, once = false, when?: (q: Record<string, string>) => boolean): void { this.refusals.push({ method, path, status, once, ...(when ? { when } : {}) }); }
  lift(): void { this.refusals.length = 0; }
  /** The calls that reached one route, in order. */
  to(method: string, path: RegExp): MCall[] { return this.calls.filter((c) => c.method === method && path.test(c.path)); }
  get requests(): MCall[] { return this.calls.filter((c) => c.method !== 'OPTIONS'); }

  async install(context: BrowserContext): Promise<void> {
    await context.route((url) => FAMILY.test(url.pathname), (route) => this.handle(route));
  }

  // ---- the world
  /** Adds one candidate (and its role when the role is new) to the harness world and says who manages it. */
  add(co: Co, c: Partial<Cand> & Pick<Cand, 'id' | 'name' | 'stage' | 'role_id'>, x: Extra): Cand {
    const w = this.hire.world;
    const cand: Cand = {
      level: 'MID', email: `${c.name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.org`, stage_entered_at: iso(this.now - DAY), due_at: iso(this.now + 4 * DAY),
      sla_status: 'ON_TRACK', mine: true, company: co, ...c,
    };
    w.cands.push(cand);
    this.extra.set(cand.id, x);
    this.recorder.set(cand.id, { can_move: x.can_move ?? false, can_decide: x.can_decide ?? false });
    return cand;
  }
  addRole(co: Co, id: string, title: string, hmEmail: string): Role {
    const r: Role = {
      role_id: id, job_title: title, department: 'Operations', level: 'MID', hiring_manager_id: hmEmail, hiring_manager_name: '', opened_at: '2026-10-12T08:00:00.000Z',
      status: 'OPEN', criteria: ['technical', 'communication'], panel_size: 3, company: co,
    };
    this.hire.world.roles.push(r);
    return r;
  }
  /** The row each role's `hiring_manager_id` shows is the person's sign-in id; it is filled in when the answer is made. */
  private personOf(email: string): string | null { return this.subOf(email) ?? null; }

  private whoIs(authorization: string | null): Who | null {
    const sub = authorization && JWT.test(authorization) ? subOfBearer(authorization) : null;
    if (!sub) return null;
    for (const [email, w] of this.emails) if (this.subOf(email) === sub) return w;
    return null;
  }

  private async handle(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const authorization = request.headers()['authorization'] ?? null;
    const caller = this.whoIs(authorization);
    // A Recruiter, an unknown person or a call with no token: the harness's own fake answers, as before.
    const isManager = !!caller && caller.groups.includes('manager') && !(caller.groups.includes('hr_staff') && caller.groups.includes('perm-recruitment'));
    if (!isManager || !caller) return route.fallback();
    const call: MCall = { method: request.method(), path: url.pathname, query: Object.fromEntries(url.searchParams), email: caller.email, status: 0 };
    this.calls.push(call);
    const refusal = this.refusals.find((r) => r.method === call.method && r.path.test(call.path) && (!r.when || r.when(call.query)));
    if (refusal) {
      if (refusal.once) this.refusals.splice(this.refusals.indexOf(refusal), 1);
      if (refusal.status === 0) { call.status = -1; return route.abort('internetdisconnected'); }
      return this.send(route, call, refusal.status, { error: 'Internal Server Error' }, null);
    }
    const [status, body, schemaKey] = this.answer(call, caller);
    return this.send(route, call, status, body, schemaKey);
  }

  private send(route: Route, call: MCall, status: number, body: unknown, schemaKey: string | null): Promise<void> {
    call.status = status;
    if (schemaKey) {
      const schema = contract().doc.paths?.[schemaKey]?.get?.responses?.[String(status)]?.content?.['application/json']?.schema;
      if (schema) this.contractErrors.push(...contract().check(schema, body).map((p) => `GET ${schemaKey} ${status}: ${p}`));
    }
    return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'private, no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  }

  private inCompany(c: Cand): Co | null { return this.hire.world.roles.find((r) => r.role_id === c.role_id)?.company ?? c.company ?? null; }
  private x(c: Cand): Extra | undefined { return this.extra.get(c.id); }
  /** The rule of A1, written once: at Interview, every required interview done, no Not hired waiting, the decision decider HR_OR_HM. */
  awaiting(c: Cand): boolean {
    const x = this.x(c);
    return c.stage === 'INTERVIEW' && !c.pending && c.interviews_required !== null && c.interviews_required !== undefined && (c.interviews_done ?? 0) >= c.interviews_required && (x?.decider ?? 'HR_OR_HM') === 'HR_OR_HM';
  }
  private relation(c: Cand, caller: Who): 'hiringManager' | 'panel' | null {
    const x = this.x(c);
    if (!x || this.inCompany(c) !== caller.company) return null;
    if (x.hm.toLowerCase() === caller.email.toLowerCase()) return 'hiringManager';
    if ((x.panel ?? []).some((e) => e.toLowerCase() === caller.email.toLowerCase())) return 'panel';
    return null;
  }

  private answer(call: MCall, caller: Who): [number, unknown, string | null] {
    const { method, path, query } = call;
    const notFound: [number, unknown, string | null] = [404, { error: 'Not found', code: 'NOT_FOUND' }, null];
    const forbidden: [number, unknown, string | null] = [403, { error: 'Forbidden', code: 'FORBIDDEN' }, null];
    if (!this.modulesOf(caller.company).includes('recruitment')) return [403, { error: 'Forbidden' }, null];
    let m: RegExpExecArray | null;
    if (method !== 'GET') return [404, { message: 'Not Found' }, null];

    if (path.endsWith('/v1/feedback-due')) {
      const items = this.tasks.get(caller.email) ?? [];
      return [200, { items: items.map((t) => ({ kind: 'INTERVIEW_FEEDBACK', ...t })), more: false }, '/v1/feedback-due'];
    }
    if (path.endsWith('/v1/candidates')) {
      const bad = (field: string): [number, unknown, string | null] => [400, { error: 'Bad request', code: 'INVALID_FIELD', field }, null];
      if (query['awaiting_decision'] !== undefined && query['awaiting_decision'] !== 'true') return bad('awaiting_decision');
      if (query['mine'] !== undefined && query['mine'] !== 'true') return bad('mine');
      const own = this.hire.world.cands.filter((c) => this.relation(c, caller) === 'hiringManager');
      const counts = {
        all: own.filter((c) => c.stage !== 'NOT_HIRED').length, mine: own.length,
        overdue: own.filter((c) => c.sla_status === 'OVERDUE' && c.stage !== 'HIRED' && c.stage !== 'NOT_HIRED').length,
        due_soon: own.filter((c) => c.sla_status === 'DUE_SOON' && c.stage !== 'HIRED' && c.stage !== 'NOT_HIRED').length,
        not_hired: own.filter((c) => c.stage === 'NOT_HIRED').length,
      };
      let list = own;
      if (query['awaiting_decision'] === 'true') list = list.filter((c) => this.awaiting(c));
      if (query['stage']) list = list.filter((c) => c.stage === query['stage']);
      if (query['role_id']) list = list.filter((c) => c.role_id === query['role_id']);
      if (query['search']) { const q = query['search'].trim().toLowerCase(); list = list.filter((c) => c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q) || String(this.hire.candRow(c, false).role_title ?? '').toLowerCase().includes(q)); }
      list = [...list].sort((a, b) => (a.id < b.id ? -1 : 1));
      const from = query['nextToken'] ? Number(Buffer.from(query['nextToken'], 'base64url').toString('utf8')) : 0;
      const limit = Math.min(Number(query['limit'] ?? 50) || 50, this.pageSize);
      const page = list.slice(from, from + limit);
      const rows = page.map((c) => ({ ...this.hire.candRow(c, false), hiring_manager_id: this.personOf(this.x(c)!.hm) }));
      const body: { candidates: unknown[]; counts: typeof counts; nextToken?: string } = { candidates: rows, counts };
      if (from + limit < list.length) body.nextToken = Buffer.from(String(from + limit)).toString('base64url');
      return [200, body, '/v1/candidates'];
    }
    if ((m = /\/v1\/candidates\/([^/]+)\/interviews$/.exec(path))) {
      const c = this.hire.world.cands.find((x) => x.id === decodeURIComponent(m![1]!));
      const rel = c ? this.relation(c, caller) : null;
      if (!c || !rel) return notFound;
      const x = this.x(c)!;
      const mine = (x.interviews ?? []).filter((i) => rel === 'hiringManager' || i.own);
      const interviews = mine.map((i) => this.interviewRow(i, !!i.own));
      return [200, { interviews, required: rel === 'hiringManager' && c.stage === 'INTERVIEW' ? { done: c.interviews_done ?? 0, total: c.interviews_required ?? 0 } : null, decider_name: null }, '/v1/candidates/{id}/interviews'];
    }
    if ((m = /\/v1\/candidates\/([^/]+)\/events$/.exec(path))) {
      const c = this.hire.world.cands.find((x) => x.id === decodeURIComponent(m![1]!));
      return c && this.relation(c, caller) ? [200, { events: [], total: 0 }, '/v1/candidates/{id}/events'] : notFound;
    }
    if ((m = /\/v1\/candidates\/([^/]+)\/scores$/.exec(path))) {
      const c = this.hire.world.cands.find((x) => x.id === decodeURIComponent(m![1]!));
      return c && this.relation(c, caller) ? [200, { candidate_id: c.id, final_score: null, interviews: [] }, null] : notFound;
    }
    // NH-321 step B (child lock nh-301.4): the record reads the candidate's CV. This world has none to show, so it answers 404: no CV card.
    if (/\/v1\/candidates\/[^/]+\/cv$/.test(path)) return [404, { error: 'Not found' }, null];
    if ((m = /\/v1\/candidates\/([^/]+)$/.exec(path)) && m[1] !== 'old-system') {
      const c = this.hire.world.cands.find((x) => x.id === decodeURIComponent(m![1]!));
      const rel = c ? this.relation(c, caller) : null;
      if (!c || !rel) return notFound;
      const x = this.x(c)!;
      const open = c.stage !== 'HIRED' && c.stage !== 'NOT_HIRED';
      this.recorder.set(c.id, { can_move: rel === 'hiringManager' && open && !!x.can_move, can_decide: rel === 'hiringManager' && !!x.can_decide });
      return [200, this.recorder.recordOf(c), '/v1/candidates/{id}'];
    }
    if (path.endsWith('/v1/intelligence/tiles')) return [200, { tiles: [] }, null];
    if (path.endsWith('/v1/roles/options')) return [200, this.hire.world.options[caller.company], '/v1/roles/options'];
    if (path.endsWith('/v1/roles')) {
      const mine = this.hire.world.roles.filter((r) => r.company === caller.company && r.hiring_manager_id === caller.email);
      return [200, { roles: mine.map((r) => ({ role_id: r.role_id, job_title: r.job_title })) }, null];
    }
    if (/\/v1\/offers(\/|$)/.test(path)) return forbidden;
    if ((m = /\/v1\/interviews\/([^/]+)$/.exec(path))) {
      const id = decodeURIComponent(m[1]!);
      const t = [...this.tasks.get(caller.email) ?? []].find((x) => x.interview_id === id);
      if (!t) return notFound;
      return [200, {
        id, candidate_first: t.candidate_first, candidate_last: t.candidate_last, role_title: t.role_title, type: t.type, at: t.at, status: 'SCHEDULED',
        criteria: [{ key: 'technical', label: 'Technical' }, { key: 'communication', label: 'Communication' }], my_feedback: 'WAITING', my_vote: null, can: { capture_feedback: true },
      }, '/v1/interviews/{id}'];
    }
    this.unknown.push(`${method} ${path}`);
    return [404, { message: 'Not Found' }, null];
  }

  private interviewRow(i: NonNullable<Extra['interviews']>[number], own: boolean): Record<string, unknown> {
    return {
      id: i.id, type: i.type, type_label: null, at: i.at, status: i.status, length_minutes: 60, where: 'ONLINE', place: null, video_link: null, sequence: 1,
      closed_reason: null, closed_by_name: null, closed_at: null,
      can: { reschedule: false, cancel: false, did_not_happen: false, mark_done: false, capture_feedback: own && i.status === 'SCHEDULED' },
      panel: [{ kind: 'PERSON', person_id: 'p-1', name: 'Thandi Dube', feedback: i.status === 'COMPLETED' ? 'GIVEN' : 'WAITING', due_at: null }],
      votes: [],
    };
  }
}

// ---------------------------------------------------------------- the fixture
type Fx = { mgr: ManagerFake | null };
export const test = base.extend<Fx>({
  mgr: [
    async ({ context, cognito, modules, hire, now }, use) => {
      if (ON_DEV) return use(null);
      const m = modules as ModulesFake;
      const fake = new ManagerFake(hire!, (email) => cognito!.subOf(email), (co) => m.answers[co], now);
      for (const w of EVERYONE) { if (cognito!.subOf(w.email) === undefined) cognito!.addAccount(w); fake.assign(w); m.assign(w.email, w.company); hire!.assign(w); }
      await fake.install(context);
      await use(fake);
      expect(fake.contractErrors, 'every answer of the manager fake matches api/openapi.yaml').toEqual([]);
      expect(fake.unknown, 'the page made no request nobody here knows').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

// ---------------------------------------------------------------- the world of these tests
export const CAND = {
  bongani: 'cand-m-bongani', tendai: 'cand-m-tendai', pule: 'cand-m-pule', amahle: 'cand-m-amahle', tariro: 'cand-m-tariro', kagiso: 'cand-m-kagiso',
  dineo: 'cand-m-dineo', nomvula: 'cand-m-nomvula', lwazi: 'cand-m-lwazi', zanele: 'cand-m-zanele',
  karabo: 'cand-o-karabo', vusi: 'cand-o-vusi', hlengiwe: 'cand-b-hlengiwe', mandla: 'cand-b-mandla',
} as const;

/**
 * The world: Sipho Ndlovu (MGR.a) hires for Fleet controller and Warehouse supervisor (ten candidates, two waiting for his decision), Farai
 * Chikwanha (MGR.other) for Finance analyst (Karabo, and Vusi whose panel Sipho sits on), Lindiwe Peters (MGR.b, company B) for Dispatch lead.
 * Times are counted from the fixed `now` (19 Nov 2026 10:00 in Johannesburg).
 */
/** The default task lists: Sipho has four, company B's manager one. */
export function seedTasks(fake: ManagerFake): void {
  const A = MGR.a.email, B = MGR.b.email;
  const t = (id: string, first: string, last: string, role: string | null, type: string | null, at: string | null, due: string | null): Task => ({ interview_id: id, candidate_first: first, candidate_last: last, role_title: role, type, at, due_at: due });
  const at = (n: number) => iso(fake.now + n * DAY);
  fake.tasks.set(A, [
    t('iv-tendai-9', 'Tendai', 'Ncube', 'Warehouse supervisor', 'TECHNICAL', '2026-11-10T08:00:00.000Z', at(0)),
    t('iv-vusi-1', 'Vusi', 'Naidoo', 'Finance analyst', 'FINAL', null, at(-2)),
    t('iv-palesa-1', 'Palesa', 'Mofokeng', null, 'PHONE_SCREEN', '2026-11-12T08:00:00.000Z', at(3)),
    t('iv-ayanda-1', 'Ayanda', 'Mkhize', 'Fleet controller', 'BEHAVIORAL', '2026-11-13T08:00:00.000Z', null),
  ]);
  fake.tasks.set(B, [t('iv-hlengiwe-1', 'Hlengiwe', 'Sibiya', 'Dispatch lead', 'TECHNICAL', '2026-11-11T08:00:00.000Z', at(1))]);
}

export function seedWorld(fake: ManagerFake): void {
  const A = MGR.a.email, O = MGR.other.email, B = MGR.b.email;
  fake.addRole('A', 'role-m-fleet', 'Fleet controller', A);
  fake.addRole('A', 'role-m-warehouse', 'Warehouse supervisor', A);
  fake.addRole('A', 'role-m-finance', 'Finance analyst', O);
  fake.addRole('B', 'role-m-dispatch', 'Dispatch lead', B);
  const iv = (id: string, type: string, status: 'SCHEDULED' | 'COMPLETED', day: number, own = false) => ({ id, type, status, at: iso(fake.now + day * DAY), own });
  fake.add('A', { id: CAND.bongani, name: 'Bongani Mthembu', stage: 'INTERVIEW', role_id: 'role-m-fleet', interviews_done: 3, interviews_required: 3, sla_status: 'OVERDUE', due_at: iso(fake.now - 2 * DAY) },
    { hm: A, can_move: false, can_decide: true, interviews: [iv('iv-bongani-1', 'TECHNICAL', 'COMPLETED', -9), iv('iv-bongani-2', 'FINAL', 'SCHEDULED', 2, true), iv('iv-bongani-3', 'BEHAVIORAL', 'SCHEDULED', 3)] });
  fake.add('A', { id: CAND.tendai, name: 'Tendai Ncube', stage: 'INTERVIEW', role_id: 'role-m-warehouse', interviews_done: 2, interviews_required: 2, sla_status: 'DUE_SOON', due_at: iso(fake.now + 3_600_000) },
    { hm: A, can_move: true, can_decide: true, interviews: [iv('iv-tendai-1', 'TECHNICAL', 'COMPLETED', -9)] });
  fake.add('A', { id: CAND.pule, name: 'Pule Maseko', stage: 'INTERVIEW', role_id: 'role-m-warehouse', interviews_done: 1, interviews_required: 2 }, { hm: A, can_move: false, can_decide: false });
  fake.add('A', { id: CAND.amahle, name: 'Amahle Dlamini', stage: 'APPLIED', role_id: 'role-m-fleet', source: 'Referral' }, { hm: A });
  fake.add('A', { id: CAND.tariro, name: 'Tariro Moyo', stage: 'SCREENING', role_id: 'role-m-fleet' }, { hm: A });
  fake.add('A', { id: CAND.kagiso, name: 'Kagiso Molefe', stage: 'OFFER', role_id: 'role-m-warehouse', offer_state: 'SENT' }, { hm: A, can_move: true, can_decide: true });
  fake.add('A', { id: CAND.dineo, name: 'Dineo Kruger', stage: 'HIRED', role_id: 'role-m-fleet' }, { hm: A });
  fake.add('A', { id: CAND.nomvula, name: 'Nomvula Zulu', stage: 'NOT_HIRED', role_id: 'role-m-fleet', not_hired_reason: 'NOT_RIGHT_SKILLS' }, { hm: A, can_decide: true });
  // Ready by the interviews but not waiting on the manager: the decision decider is HR_ONLY (rule A1).
  fake.add('A', { id: CAND.lwazi, name: 'Lwazi Buthelezi', stage: 'INTERVIEW', role_id: 'role-m-fleet', interviews_done: 3, interviews_required: 3 }, { hm: A, decider: 'HR_ONLY', can_decide: false });
  // Ready, but a Not hired waits for someone to confirm it (D-301.11).
  fake.add('A', { id: CAND.zanele, name: 'Zanele Pillay', stage: 'INTERVIEW', role_id: 'role-m-warehouse', interviews_done: 2, interviews_required: 2, pending: { by: 'x', reason: 'WITHDREW', awaiting: { kind: 'HR' } } }, { hm: A, can_decide: true });
  // Farai's candidates. Sipho sits on Vusi's panel only.
  fake.add('A', { id: CAND.karabo, name: 'Karabo Jacobs', stage: 'INTERVIEW', role_id: 'role-m-finance', interviews_done: 2, interviews_required: 2 }, { hm: O, can_decide: true });
  fake.add('A', { id: CAND.vusi, name: 'Vusi Naidoo', stage: 'INTERVIEW', role_id: 'role-m-finance', interviews_done: 0, interviews_required: 2 },
    { hm: O, panel: [A], can_move: true, can_decide: true, interviews: [iv('iv-vusi-1', 'TECHNICAL', 'SCHEDULED', 1, true), iv('iv-vusi-2', 'FINAL', 'SCHEDULED', 4)] });
  // Company B.
  fake.add('B', { id: CAND.hlengiwe, name: 'Hlengiwe Sibiya', stage: 'APPLIED', role_id: 'role-m-dispatch' }, { hm: B });
  fake.add('B', { id: CAND.mandla, name: 'Mandla Cele', stage: 'INTERVIEW', role_id: 'role-m-dispatch', interviews_done: 2, interviews_required: 2 }, { hm: B, can_decide: true });

  seedTasks(fake);
}

// ---------------------------------------------------------------- doing things
export const noBackendOnly = (): void => base.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
export const isPhone = (): boolean => base.info().project.name === 'phone-390';

/** Signs the person in from the sign-in page and waits for the page the app sends them to. `to` is where they must land. */
export async function enterAs(page: Page, signIn: SignInPage, w: Who, to: string | RegExp): Promise<void> {
  await signIn.open();
  await signIn.signInAs(w);
  await expect(page).toHaveURL(to);
  await expect(page.locator('main h1').first()).toBeVisible();
}

/** Everything the page says in the main area, whitespace squeezed. */
export const mainText = async (page: Page): Promise<string> => (await page.locator('main').innerText()).replace(/[\s ]+/g, ' ').trim();
