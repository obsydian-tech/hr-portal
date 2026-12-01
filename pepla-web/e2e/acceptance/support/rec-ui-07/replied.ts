import type { BrowserContext, Locator, Page, Route } from '@playwright/test';
import { ON_DEV } from '../fixtures';
import { iso, requestProblems, type Call, type Co, type HireFake } from '../rec-ui/harness';
import { pendingRecords } from '../rec-ui-02/pending';
import { expect, main, test as base, type RecordFake } from '../rec-ui-02/record';
import { WHO } from '../rec-ui/harness';

/**
 * REC-UI-07 · "Candidate replied" button and "Last heard from" line on the candidate record (Jira NH-308, epic NH-223, green). Lock
 * acceptance-lock/rec-ui-07. Spec: onboarding-cards/specs/REC-UI-07.md (R-1 to R-7, AC-1 to AC-10), its checks REC-UI-07-spec-check.md
 * (F-1 to F-6, S-1 to S-11) and -round2.md. Backend: REC-17 (NH-307, PR 585): `POST /v1/candidates/{id}/replied`, `last_heard_from` on
 * `GET /v1/candidates/{id}`.
 *
 * The record fake (support/rec-ui-02/record.ts, locked) is wrapped, as pending.ts, hired.ts and reopen.ts wrap it: every record answer
 * of a test that uses this file carries `last_heard_from` for the candidates a test has given a date (and for no other, so a panel-shaped
 * answer and every older fake stay as they are). This file adds the one route the record fake does not know, `POST /v1/candidates/{id}/replied`,
 * on the same browser context, after the harness, so it answers first. record.ts and the harness do not move.
 *
 * The fake follows the server's rules (lambda/updateCandidate/index.js, REC-17 rules 4 and 5): no token is 401; a caller who is not a
 * Recruiter of a company that has Recruitment on is 403 before any look at the candidate; another company's candidate, or none, is 404;
 * Hired and Not hired are 409 `{ error: 'Conflict', code: 'CANDIDATE_CLOSED' }`; otherwise 200 `{ last_heard_from: { at, source } }`.
 * The date a 200 answers is set by the test (`replied.answer`); the fake never reads the browser clock, so a page that writes "today"
 * itself is caught. Every request is recorded whole (headers, body, query) so a test reads what the page really sent.
 * Nothing here calls Bedrock or any paid AI.
 */

export const W7 = {
  button: 'Candidate replied',
  line: (day: string) => `Last heard from ${day}`,
  saveFail: 'Your change could not be saved. Try again.',
  notFound: 'This candidate could not be found.',
} as const;
/** Words no new line may use (AC-9). */
export const BANNED_7 = /\b(Masked|Rejected|sentiment|Last contact)\b/i;
export const CODES = ['APPLIED', 'OFFER_ANSWERED', 'INTERVIEW_DONE', 'HR_RECORDED'] as const;
export type Source = (typeof CODES)[number];
export type Heard = { at: string; source: Source };

/** One recorded request to the replied route, whole. */
export type RepliedCall = Call & { headers: Record<string, string>; hasBody: boolean };

export type Refusal7 = { status?: number; body?: unknown; abort?: boolean; once?: boolean; hold?: boolean; id?: string };

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, idempotency-key',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, OPTIONS',
};
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;
const isRepliedPath = (pathname: string): RegExpExecArray | null => /\/v1\/candidates\/([^/]+)\/replied$/.exec(pathname);

export class RepliedFake {
  readonly calls: RepliedCall[] = [];
  /** Contract problems the fake itself finds (a request the file does not describe). */
  readonly contractErrors: string[] = [];
  /** Per candidate: the `last_heard_from` the record answer carries. A candidate with no entry has no such field. */
  readonly heard = new Map<string, Heard>();
  /** What the next 200 answers (the test sets it; never the browser clock). */
  answer: Heard = { at: '2026-11-26T09:30:00.000Z', source: 'HR_RECORDED' };
  private readonly refusals: Refusal7[] = [];
  private readonly held: Array<{ id: string; go: () => void }> = [];
  private readonly emails = new Map<string, import('../rec-ui/harness').Who>();
  private seq = 0;

  constructor(private readonly hire: HireFake, private readonly record: RecordFake, private readonly subOf: (email: string) => string | undefined, private readonly modulesOf: (co: Co) => string[]) {}

  assign(who: import('../rec-ui/harness').Who): void { this.emails.set(who.email.toLowerCase(), who); }
  /** Sets (or removes, with null) the date the record answer carries for one candidate. */
  setHeard(id: string, at: string | null, source: Source = 'APPLIED'): void { if (at === null) this.heard.delete(id); else this.heard.set(id, { at, source }); }
  refuse(r: Refusal7): void { this.refusals.push({ once: true, ...r }); }
  lift(): void { this.refusals.length = 0; }
  release(): void { for (const h of this.held.splice(0)) h.go(); }
  /** Releases only the held presses of one candidate (the others stay out). */
  releaseFor(id: string): void { for (const h of this.held.filter((x) => x.id === id)) { this.held.splice(this.held.indexOf(h), 1); h.go(); } }
  get heldCount(): number { return this.held.length; }
  /** Every request but preflights; `of(id)` only that candidate's. */
  get requests(): RepliedCall[] { return this.calls.filter((c) => c.method !== 'OPTIONS'); }
  of(id: string): RepliedCall[] { return this.requests.filter((c) => c.path.endsWith(`/v1/candidates/${id}/replied`)); }

  async install(context: BrowserContext): Promise<void> {
    await context.route((url) => !!isRepliedPath(url.pathname), (route) => this.handle(route));
  }

  private who(sub: string | null) {
    if (!sub) return null;
    for (const [email, who] of this.emails) if (this.subOf(email) === sub) return who;
    return null;
  }

  private async handle(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const authorization = request.headers()['authorization'] ?? null;
    const who = authorization && JWT.test(authorization) ? this.who(subOfBearer(authorization)) : null;
    const headers = request.headers();
    const raw = `${request.method()} ${url.pathname}${url.search}\n${JSON.stringify(headers)}\n${request.postData() ?? ''}`;
    const call: RepliedCall = {
      seq: ++this.seq, method: request.method(), path: url.pathname, query: Object.fromEntries(url.searchParams), idempotencyKey: headers['idempotency-key'] ?? null,
      body: request.postData() ?? null, authorization, email: who?.email ?? null, company: who?.company ?? null, raw, status: 0, headers, hasBody: request.postData() !== null,
    };
    this.calls.push(call);
    if (request.method() !== 'POST') return this.send(route, call, 405, { message: 'Method Not Allowed' });
    const id = decodeURIComponent(isRepliedPath(url.pathname)![1]!);
    const refusal = this.refusals.find((r) => !r.id || r.id === id);
    if (refusal) {
      if (refusal.once) this.refusals.splice(this.refusals.indexOf(refusal), 1);
      if (refusal.hold) await new Promise<void>((go) => this.held.push({ id, go }));
      if (refusal.abort) { call.status = -1; return route.abort('internetdisconnected'); }
      if (!refusal.hold || refusal.status) return this.send(route, call, refusal.status ?? 500, refusal.body ?? { error: 'Internal Server Error' });
    }
    if (!authorization || !JWT.test(authorization)) return this.send(route, call, 401, { message: 'Unauthorized' });
    if (!who) return this.send(route, call, 403, { error: 'Forbidden' });
    const wrong = requestProblems(call.method, call.path, call.query);
    if (wrong.length) { this.contractErrors.push(...wrong); return this.send(route, call, 404, { message: 'Not Found' }); }
    const recruiter = who.groups.includes('hr_staff') && who.groups.includes('perm-recruitment');
    if (!recruiter || !this.modulesOf(who.company).includes('recruitment')) return this.send(route, call, 403, { error: 'Forbidden' });
    const c = this.hire.world.cands.find((x) => x.id === id);
    // Another company's candidate, or none: the same 404 (ownsRow, TEN-01), never a 403.
    if (!c || this.record.companyOf(c) !== who.company) return this.send(route, call, 404, { error: 'Not found' });
    if (c.stage === 'HIRED' || c.stage === 'NOT_HIRED') return this.send(route, call, 409, { error: 'Conflict', code: 'CANDIDATE_CLOSED' });
    this.heard.set(id, { ...this.answer });
    return this.send(route, call, 200, { last_heard_from: { ...this.answer } });
  }

  private send(route: Route, call: RepliedCall, status: number, body: unknown): Promise<void> {
    call.status = status;
    return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'private, no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) });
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

// ---------------------------------------------------------------- the fixture
type Fx = { replied: RepliedFake | null };
export const test = base.extend<Fx>({
  replied: [
    async ({ context, cognito, modules, hire, record }, use) => {
      if (ON_DEV) return use(null);
      const fake = new RepliedFake(hire!, record!, (email) => cognito!.subOf(email), (co) => (modules as { answers: Record<Co, string[]> }).answers[co]);
      for (const who of Object.values(WHO)) fake.assign(who);
      // The record answers carry the waiting decision (so a pending Not hired is real) and `last_heard_from` for the candidates a test dated.
      pendingRecords(record!, hire!);
      const inner = record!.recordOf.bind(record!);
      record!.recordOf = (c) => {
        const out = inner(c);
        const h = fake.heard.get(c.id);
        if (h) out['last_heard_from'] = { ...h };
        return out;
      };
      // Registered after the harness's and the record fake's routes, so this one answers `POST /v1/candidates/{id}/replied` first.
      await fake.install(context);
      await use(fake);
      expect(fake.contractErrors, 'every replied request matches api/openapi.yaml').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

// ---------------------------------------------------------------- page helpers
/** The line, by its words (any date). */
export const lineOf = (page: Page): Locator => main(page).getByText(/^Last heard from /);
/** The line's polite region: the element with role "status" whose words start "Last heard from". */
export const statusRegion = (page: Page): Locator => main(page).locator('[role="status"]').filter({ hasText: /^\s*Last heard from / });
/** The button named exactly "Candidate replied". */
export const repliedButton = (page: Page): Locator => main(page).getByRole('button', { name: W7.button, exact: true });
/** Every place on the page whose words hold "Last heard from" (the line must be drawn once). */
export const lineCount = async (page: Page): Promise<number> => (((await main(page).innerText()).match(/Last heard from/g)) ?? []).length;
/** A moment as the app's `shortDate` writes it (Johannesburg day, no leading zero). */
export const sast = (isoTime: string): string => {
  const d = new Date(Date.parse(isoTime) + 2 * 3_600_000);
  return `${d.getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
export { iso };
