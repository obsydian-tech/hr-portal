import type { BrowserContext, Route } from '@playwright/test';
import { ON_DEV } from '../fixtures';
import { REASONS, contract, type Call, type Co, type HireFake, type Who } from '../rec-ui/harness';
import { entryOut, type Entry } from '../int-ui/summary';
import { MGR, test as base, expect, type MCall, type ManagerFake } from '../nh-301-b/world';

/**
 * NH-310 · Decide for the hiring manager (Jira NH-310, amber; lock acceptance-lock/nh-310). Spec: onboarding-cards/specs/NH-310.md (rules
 * 1 to 7, AC-1 to AC-9, D-310.1 to .9), its check NH-310-spec-check.md (rounds 1 and 2). Where the spec is silent, cards/nh-310.md says what
 * these tests take (T-310.1 up).
 *
 * The manager's world, people and reads are NH-301 step B's (support/nh-301-b/world.ts, used as it is: `seedWorld`, `MGR`, `CAND`). That fake
 * answers a manager's GETs only. This file adds, for a caller whose groups make them a hiring manager (the same test as world.ts), the three
 * routes a Decide can reach, answered as the merged server does on develop d7ce49d. It is installed after world.ts's fake, so it answers
 * first; every other request goes on untouched (`route.fallback()`).
 *   PUT  /v1/candidates/{id}/stage      lambda/shared/recruitment-actions/move-candidate.mjs for a manager: Idempotency-Key required (400), one
 *        answer per key; not their candidate (other company, other manager, panel seat only, unknown) 404; a manager may only move Interview
 *        to Offer and only when the record gives them `can_move` (the move decider), else 403 FORBIDDEN; missing required interviews 409
 *        INTERVIEWS_INCOMPLETE; then 200 and the candidate is at Offer.
 *   POST /v1/candidates/{id}/not-hired  record-not-hired.mjs for a manager: their candidate with `can_decide` only (403 otherwise, 404 when not
 *        theirs); 200 and the candidate is Not hired.
 *   GET  /v1/candidates/{id}            world.ts's own answer, plus `not_hired_pending` when a Not hired waits (T-310.2): the real record sends it
 *        (api/openapi.yaml CandidateRecord, getCandidate), world.ts's record leaves it out, and rule 1 needs it. The read is still kept in
 *        world.ts's `calls`, and its answer is checked against the file as world.ts does.
 *   GET  /v1/candidates/{id}/scores     submitVote/rec07.mjs: every vote to the hiring manager the decision decider allows (the same rule as
 *        `can_decide`), the own-only shape to anyone else related, 404 when not theirs. The entries are what the test sets.
 * `next` makes the next move answer a given status once (403, 409 INTERVIEWS_INCOMPLETE, 500), as the server would after the record was read.
 * Every request these routes get is kept in `calls` (with the raw request, so `companyIdIn` can read it). Nothing here calls any paid AI.
 */

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, idempotency-key',
  'access-control-allow-methods': 'GET, POST, PUT, OPTIONS',
};
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;
const ROUTES = /\/v1\/candidates\/[^/]+\/(stage|not-hired|scores)$/;
const RECORD = /\/v1\/candidates\/([^/]+)$/;

function subOfBearer(authorization: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(authorization.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch { return null; }
}

export class DecideFake {
  readonly calls: Call[] = [];
  private readonly people = new Map<string, Who>();
  private readonly keyed = new Map<string, { status: number; body: unknown }>();
  private readonly entries = new Map<string, Entry[]>();
  private queued: { status: number; body: unknown; then?: () => void } | null = null;
  private seq = 0;

  constructor(private readonly hire: HireFake, private readonly mgr: ManagerFake, private readonly subOf: (email: string) => string | undefined) {}

  assign(w: Who): void { this.people.set(w.email.toLowerCase(), w); }
  /** The scores entries one candidate's hiring manager reads (in the server's order). */
  scores(candidateId: string, e: Entry[]): void { this.entries.set(candidateId, e); }
  /** The next move answers this once; `then` runs when it is sent (for example the record then says `can_decide` false). */
  next(status: number, body: unknown, then?: () => void): void { this.queued = { status, body, ...(then ? { then } : {}) }; }
  /** Calls to one route, preflights left out. */
  to(method: string, path: RegExp): Call[] { return this.calls.filter((c) => c.method === method && path.test(c.path)); }
  get puts(): Call[] { return this.to('PUT', /\/stage$/); }
  get posts(): Call[] { return this.to('POST', /\/not-hired$/); }
  scoreReads(candidateId?: string): Call[] { return this.to('GET', /\/scores$/).filter((c) => !candidateId || c.path.endsWith(`/v1/candidates/${candidateId}/scores`)); }
  /** Every write a manager sent through any route this file or world.ts knows. */
  get writes(): Call[] { return this.calls.filter((c) => c.method !== 'GET' && c.method !== 'OPTIONS'); }

  async install(context: BrowserContext): Promise<void> {
    await context.route((url) => ROUTES.test(url.pathname) || (RECORD.test(url.pathname) && !url.pathname.endsWith('/old-system')), (route) => this.handle(route));
  }

  private whoIs(authorization: string | null): Who | null {
    const sub = authorization && JWT.test(authorization) ? subOfBearer(authorization) : null;
    if (!sub) return null;
    for (const [email, w] of this.people) if (this.subOf(email) === sub) return w;
    return null;
  }

  private companyOf(roleId: string, fallback?: Co): Co | null { return this.hire.world.roles.find((r) => r.role_id === roleId)?.company ?? fallback ?? null; }

  private async handle(route: Route): Promise<void> {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const authorization = request.headers()['authorization'] ?? null;
    const caller = this.whoIs(authorization);
    const isManager = !!caller && caller.groups.includes('manager') && !(caller.groups.includes('hr_staff') && caller.groups.includes('perm-recruitment'));
    if (!isManager || !caller) return route.fallback();
    const url = new URL(request.url());
    let body: unknown = null;
    try { body = request.postData() ? JSON.parse(request.postData()!) : null; } catch { body = request.postData(); }
    const call: Call = {
      seq: ++this.seq, method: request.method(), path: url.pathname, query: Object.fromEntries(url.searchParams), idempotencyKey: request.headers()['idempotency-key'] ?? null,
      body, authorization, email: caller.email, company: caller.company,
      raw: `${request.method()} ${url.pathname}${url.search}\n${JSON.stringify(request.headers())}\n${request.postData() ?? ''}`, status: 0,
    };
    if (call.method === 'GET' && RECORD.test(call.path)) return this.record(route, call, caller);
    this.calls.push(call);
    const [status, answer] = this.answer(call, caller);
    call.status = status;
    return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'private, no-store', 'content-type': 'application/json' }, body: JSON.stringify(answer) });
  }

  /** T-310.2: world.ts's record answer, with the waiting Not hired the real record carries. */
  private record(route: Route, call: Call, caller: Who): Promise<void> {
    const mcall: MCall = { method: 'GET', path: call.path, query: call.query, email: caller.email, status: 0 };
    this.mgr.calls.push(mcall);
    const [status, body] = (this.mgr as unknown as { answer(c: MCall, w: Who): [number, unknown, string | null] }).answer(mcall, caller);
    const id = decodeURIComponent(RECORD.exec(call.path)![1]!);
    const c = this.hire.world.cands.find((x) => x.id === id);
    if (status === 200 && c?.pending && c.stage !== 'HIRED' && c.stage !== 'NOT_HIRED') {
      const a = c.pending.awaiting;
      (body as Record<string, unknown>)['not_hired_pending'] = a?.kind === 'HIRING_MANAGER' && a.personId ? { awaiting: { kind: 'HIRING_MANAGER', personId: a.personId } } : { awaiting: { kind: 'HR' } };
    }
    if (status === 200) {
      const schema = contract().doc.paths?.['/v1/candidates/{id}']?.get?.responses?.['200']?.content?.['application/json']?.schema;
      if (schema) this.mgr.contractErrors.push(...contract().check(schema, body).map((p) => `GET /v1/candidates/{id} 200 (nh-310): ${p}`));
    }
    mcall.status = status;
    return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'private, no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  }

  private answer(call: Call, caller: Who): [number, unknown] {
    const id = decodeURIComponent(/\/v1\/candidates\/([^/]+)\//.exec(call.path)![1]!);
    const c = this.hire.world.cands.find((x) => x.id === id);
    const x = c ? this.mgr.extra.get(c.id) : undefined;
    const notFound: [number, unknown] = [404, { error: 'Not found', code: 'NOT_FOUND' }];
    const forbidden: [number, unknown] = [403, { error: 'Forbidden', code: 'FORBIDDEN' }];
    if (!c || !x || this.companyOf(c.role_id, c.company) !== caller.company) return notFound;
    const hm = x.hm.toLowerCase() === caller.email.toLowerCase();
    const panel = (x.panel ?? []).some((e) => e.toLowerCase() === caller.email.toLowerCase());
    if (!hm && !panel) return notFound;

    if (call.method === 'GET' && call.path.endsWith('/scores')) {
      const entries = this.entries.get(c.id) ?? [];
      if (hm && x.can_decide) return [200, { candidate_id: c.id, final_score: null, interviews: entries.map(entryOut) }];
      return [200, { candidate_id: c.id, final_score: null, interviews: [] }];
    }
    if (call.method === 'PUT' && call.path.endsWith('/stage')) {
      if (!call.idempotencyKey) return [400, { error: 'Idempotency-Key required', code: 'IDEMPOTENCY_KEY_REQUIRED' }];
      const memo = `${caller.company}|${caller.email}|PUT stage ${c.id}|${call.idempotencyKey}`;
      const seen = this.keyed.get(memo);
      if (seen) return [seen.status, seen.body];
      const reply = (status: number, b: unknown): [number, unknown] => { this.keyed.set(memo, { status, body: b }); return [status, b]; };
      if (!hm) return reply(404, { error: 'Not found', code: 'NOT_FOUND' });
      if (this.queued) { const q = this.queued; this.queued = null; q.then?.(); return reply(q.status, q.body); }
      const b = (call.body ?? {}) as { to?: string; reason?: string };
      if (!b.reason || !b.reason.trim()) return reply(400, { error: 'Reason required', code: 'REASON_REQUIRED' });
      if (c.stage !== 'INTERVIEW' || b.to !== 'OFFER' || !x.can_move) return reply(403, { error: 'Forbidden', code: 'FORBIDDEN' });
      if ((c.interviews_done ?? 0) < (c.interviews_required ?? 0)) return reply(409, { error: 'Interviews incomplete', code: 'INTERVIEWS_INCOMPLETE' });
      c.stage = 'OFFER';
      return reply(200, this.hire.candRow(c, false));
    }
    if (call.method === 'POST' && call.path.endsWith('/not-hired')) {
      if (!hm) return notFound;
      if (!x.can_decide) return forbidden;
      const b = (call.body ?? {}) as { reason?: string };
      if (!b.reason) return [400, { error: 'Reason required', code: 'REASON_REQUIRED' }];
      if (!REASONS.some(([code]) => code === b.reason)) return [400, { error: 'Invalid reason', code: 'INVALID_REASON' }];
      if (c.stage === 'NOT_HIRED' || c.stage === 'HIRED') return [409, { error: 'Not open', code: 'NOT_OPEN' }];
      c.stage = 'NOT_HIRED'; c.not_hired_reason = b.reason;
      return [200, { candidateId: c.id, stage: 'NOT_HIRED' }];
    }
    return notFound;
  }
}

type Fx = { decide: DecideFake | null };
export const test = base.extend<Fx>({
  decide: [
    async ({ context, cognito, hire, mgr }, use) => {
      if (ON_DEV) return use(null);
      const fake = new DecideFake(hire!, mgr!, (email) => cognito!.subOf(email));
      for (const w of Object.values(MGR)) fake.assign(w);
      await fake.install(context);
      await use(fake);
    },
    { auto: true },
  ],
});
export { expect };
