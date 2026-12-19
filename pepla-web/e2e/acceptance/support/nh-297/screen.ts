import type { BrowserContext, Route } from '@playwright/test';
import { ON_DEV } from '../fixtures';
import { contract, type Call, type Who } from '../rec-ui/harness';
import { MGR, type MCall, type ManagerFake } from '../nh-301-b/world';
import { expect, test as base } from '../nh-310/decide';
import type { HireFake } from '../rec-ui/harness';

/**
 * NH-297 step B · A hiring manager confirms a waiting Not hired on their candidate's record. The fake API of the screen tests.
 *
 * The manager's world is NH-301 step B's (support/nh-301-b/world.ts) and NH-310's answers for a manager's stage move and Not hired
 * (support/nh-310/decide.ts), both used as they are. Two things are added here, for a caller whose groups make them a hiring manager:
 *   POST /v1/candidates/{id}/not-hired/confirm   (and /cancel) lambda/shared/recruitment-actions/record-not-hired.mjs after this card (D-297.5):
 *        not their candidate (other manager, unknown) 404; may not decide 403; nothing waiting 409 NOTHING_PENDING; a decision that waits for
 *        another person, or for HR, 403 { error: 'Forbidden', code: 'NOT_AWAITED' }; a decision that waits for them 200
 *        { candidateId, stage: 'NOT_HIRED' } and the candidate is Not hired. `refuseNext` makes the next one answer a given status instead.
 *   GET  /v1/candidates/{id}                     world.ts's own answer (the record fake of rec-ui-02), plus `not_hired_pending` whenever the
 *        candidate carries a waiting decision, at any stage: the real record sends it from the stored row (getCandidate line 192), and a
 *        closed candidate can carry a stale one (AC-12). The answer is checked against api/openapi.yaml as world.ts does.
 * It is installed after NH-310's fake, so it answers first; every other request goes on untouched (`route.fallback()`).
 * Every confirm and cancel the manager's browser sends is kept in `calls` (with the body). Nothing here calls any paid AI.
 */

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, idempotency-key',
  'access-control-allow-methods': 'GET, POST, PUT, OPTIONS',
};
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;
const CONFIRM = /\/v1\/candidates\/([^/]+)\/not-hired\/(confirm|cancel)$/;
const RECORD = /\/v1\/candidates\/([^/]+)$/;

function subOfBearer(authorization: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(authorization.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch { return null; }
}

export class ConfirmFake {
  readonly calls: Call[] = [];
  private readonly people = new Map<string, Who>();
  private queued: { status: number; body: unknown } | null = null;
  private seq = 0;

  constructor(private readonly hire: HireFake, private readonly mgr: ManagerFake, private readonly subOf: (email: string) => string | undefined) {}

  assign(w: Who): void { this.people.set(w.email.toLowerCase(), w); }
  /** The next confirm answers this instead (once). */
  refuseNext(status: number, body: unknown): void { this.queued = { status, body }; }
  confirms(): Call[] { return this.calls.filter((c) => c.method === 'POST' && /\/not-hired\/confirm$/.test(c.path)); }
  cancels(): Call[] { return this.calls.filter((c) => c.method === 'POST' && /\/not-hired\/cancel$/.test(c.path)); }

  async install(context: BrowserContext): Promise<void> {
    await context.route((url) => CONFIRM.test(url.pathname) || (RECORD.test(url.pathname) && !url.pathname.endsWith('/old-system')), (route) => this.handle(route));
  }

  private whoIs(authorization: string | null): Who | null {
    const sub = authorization && JWT.test(authorization) ? subOfBearer(authorization) : null;
    if (!sub) return null;
    for (const [email, w] of this.people) if (this.subOf(email) === sub) return w;
    return null;
  }

  private async handle(route: Route): Promise<void> {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const authorization = request.headers()['authorization'] ?? null;
    const caller = this.whoIs(authorization);
    const isManager = !!caller && caller.groups.includes('manager') && !(caller.groups.includes('hr_staff') && caller.groups.includes('perm-recruitment'));
    if (!isManager || !caller) return route.fallback();
    const url = new URL(request.url());
    if (request.method() === 'GET' && RECORD.test(url.pathname)) return this.record(route, url, caller);
    if (request.method() !== 'POST' || !CONFIRM.test(url.pathname)) return route.fallback();
    let body: unknown = null;
    try { body = request.postData() ? JSON.parse(request.postData()!) : null; } catch { body = request.postData(); }
    const call: Call = {
      seq: ++this.seq, method: 'POST', path: url.pathname, query: Object.fromEntries(url.searchParams), idempotencyKey: request.headers()['idempotency-key'] ?? null,
      body, authorization, email: caller.email, company: caller.company,
      raw: `POST ${url.pathname}${url.search}\n${JSON.stringify(request.headers())}\n${request.postData() ?? ''}`, status: 0,
    };
    this.calls.push(call);
    const [status, answer] = this.answer(call, caller);
    call.status = status;
    return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'private, no-store', 'content-type': 'application/json' }, body: JSON.stringify(answer) });
  }

  /** The record: world.ts's answer, plus the waiting decision wherever the candidate carries one. */
  private record(route: Route, url: URL, caller: Who): Promise<void> {
    const mcall: MCall = { method: 'GET', path: url.pathname, query: Object.fromEntries(url.searchParams), email: caller.email, status: 0 };
    this.mgr.calls.push(mcall);
    const [status, body] = (this.mgr as unknown as { answer(c: MCall, w: Who): [number, unknown, string | null] }).answer(mcall, caller);
    const id = decodeURIComponent(RECORD.exec(url.pathname)![1]!);
    const c = this.hire.world.cands.find((x) => x.id === id);
    if (status === 200 && c?.pending) {
      const a = c.pending.awaiting;
      (body as Record<string, unknown>)['not_hired_pending'] = a?.kind === 'HIRING_MANAGER' && a.personId ? { awaiting: { kind: 'HIRING_MANAGER', personId: a.personId } } : { awaiting: { kind: 'HR' } };
    }
    if (status === 200) {
      const schema = contract().doc.paths?.['/v1/candidates/{id}']?.get?.responses?.['200']?.content?.['application/json']?.schema;
      if (schema) this.mgr.contractErrors.push(...contract().check(schema, body).map((p) => `GET /v1/candidates/{id} 200 (nh-297): ${p}`));
    }
    mcall.status = status;
    return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'private, no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  }

  private answer(call: Call, caller: Who): [number, unknown] {
    const id = decodeURIComponent(CONFIRM.exec(call.path)![1]!);
    const c = this.hire.world.cands.find((x) => x.id === id);
    const x = c ? this.mgr.extra.get(c.id) : undefined;
    const notFound: [number, unknown] = [404, { error: 'Not found', code: 'NOT_FOUND' }];
    if (!c || !x || x.hm.toLowerCase() !== caller.email.toLowerCase()) return notFound;
    if (this.queued) { const q = this.queued; this.queued = null; return [q.status, q.body]; }
    if (call.path.endsWith('/cancel')) {
      if (!x.can_decide) return [403, { error: 'Forbidden' }];
      if (!c.pending) return [409, { error: 'Conflict', code: 'NOTHING_PENDING' }];
      delete c.pending;
      return [200, { candidateId: c.id, pending: false }];
    }
    if (!x.can_decide) return [403, { error: 'Forbidden' }];
    if (!c.pending) return [409, { error: 'Conflict', code: 'NOTHING_PENDING' }];
    const a = c.pending.awaiting;
    const mine = a?.kind === 'HIRING_MANAGER' && a.personId === 'hm-sipho' && caller.email === MGR.a.email;
    if (!mine) return [403, { error: 'Forbidden', code: 'NOT_AWAITED' }];
    if (c.stage === 'NOT_HIRED' || c.stage === 'HIRED') return [409, { error: 'Conflict', code: 'NOT_OPEN' }];
    c.stage = 'NOT_HIRED';
    c.not_hired_reason = c.pending.reason;
    delete c.pending;
    return [200, { candidateId: c.id, stage: 'NOT_HIRED' }];
  }
}

type Fx = { confirmFake: ConfirmFake | null };
export const test = base.extend<Fx>({
  confirmFake: [
    async ({ context, cognito, hire, mgr, decide }, use) => {
      void decide; // installed after NH-310's fake, so this one answers first
      if (ON_DEV) return use(null);
      const fake = new ConfirmFake(hire!, mgr!, (email) => cognito!.subOf(email));
      for (const w of Object.values(MGR)) fake.assign(w);
      await fake.install(context);
      await use(fake);
    },
    { auto: true },
  ],
});
export { expect };
