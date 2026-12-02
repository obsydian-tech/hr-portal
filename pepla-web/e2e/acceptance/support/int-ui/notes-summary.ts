import type { BrowserContext, Locator, Page, Route } from '@playwright/test';
import { ON_DEV } from '../fixtures';
import { WHO, contract, type Who } from '../rec-ui/harness';
import { chosenOf } from './interviews';
import { NEVER_S, entryOut, expect, main, test as base, type Entry } from './summary';

/**
 * INT-UI-07 step B · "Summarise the notes with Batsi" on the Interviews tab (Jira NH-276, red; lock acceptance-lock/int-ui-07-screen).
 * The words, the fake of POST <agent API>/agent/v1/talentflow/interviews/{id}/notes-summary, a scores answer with chosen comments,
 * and the page helpers of int-ui-07-screen.spec.ts. Spec: /mnt/project-files/onboarding-cards/specs/INT-UI-07.md, rules 8 to 15 and
 * AC-12 to AC-21. Where the spec is silent, cards/int-ui-07-screen.md says what these tests take (D-T-7.S1 up).
 *
 * Imports interviews.ts and summary.ts (INT-UI-01 and INT-UI-05), edits neither. Both fakes below are registered on the browser
 * context after every older fake (the fixture depends on `scores`), so they answer first:
 *   - NotesFake answers the summary route in the shapes of spec rule 5 (step A's server), as told per test; every request is kept.
 *     The suite's `blockAi` route (fixtures.ts) aborts any /agent/v1/ request the fake does not answer, so a request this card does
 *     not expect never reaches a network.
 *   - CommentsFake answers the scores read for a candidate whose comments the test set (INT-UI-05's ScoresFake gives every vote a
 *     comment, so it cannot draw "no note"); any other scores read falls back to ScoresFake unchanged.
 * No test calls Bedrock or any paid AI; on pepla-dev (AC-21) the test login is a robot and the real server answers "AI skipped".
 */

// ---------------------------------------------------------------- the words (W-16, W-18, approved 25 Nov 2026 19:42 SAST)
export const NW = {
  /** W-16. */
  button: 'Summarise the notes with Batsi',
  /** W-18 heading. */
  heading: "Batsi's summary of the notes",
  /** W-18 failure line. */
  failed: 'Batsi could not summarise the notes. Try again in a few minutes.',
} as const;
/** The guard's labels (lambda/shared/ai-guard.mjs), shown as the server sends them (D7). */
export const AI_SKIPPED_LABEL = 'AI skipped: this is test data (cost guardrail). Nothing was sent to an AI service.';
export const AI_OFF_LABEL = 'AI is switched off here (cost guardrail). Nothing was sent to an AI service.';
export const SUMMARY = 'SUMMARY-MARK The panel agrees Bongani is careful with the forklift; one member was unsure about route planning.';
export const ALL_MODULES = ['onboarding', 'recruitment', 'ask_batsi'];

// ---------------------------------------------------------------- the summary fake

export const summaryPath = (pathname: string): RegExpExecArray | null => /\/agent\/v1\/talentflow\/interviews\/([^/]+)\/notes-summary$/.exec(pathname);
export type NotesCall = { seq: number; method: string; url: string; path: string; query: Record<string, string>; authorization: string | null; idempotencyKey: string | null; headers: Record<string, string>; body: string | null; interviewId: string; status: number };
type Final = { status: number; body?: unknown } | { abort: true };
export type NotesAnswer = Final | { hold: true; then?: Final };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type, x-api-key', 'access-control-allow-methods': 'POST, OPTIONS' };
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;

export class NotesFake {
  readonly calls: NotesCall[] = [];
  readonly contractErrors: string[] = [];
  private readonly answers: NotesAnswer[] = [];
  private readonly held: Array<() => void> = [];
  private seq = 0;
  /** The next answers, in order; once used up every request gets 200 DONE with SUMMARY. */
  answer(...a: NotesAnswer[]): void { this.answers.push(...a); }
  release(): void { for (const go of this.held.splice(0)) go(); }
  get heldCount(): number { return this.held.length; }
  /** Every request that is not a preflight. */
  posts(): NotesCall[] { return this.calls.filter((c) => c.method !== 'OPTIONS'); }

  async install(context: BrowserContext): Promise<void> {
    await context.route((url) => !!summaryPath(url.pathname), (route) => this.handle(route));
  }

  private async handle(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const headers = request.headers();
    const call: NotesCall = {
      seq: ++this.seq, method: request.method(), url: url.href, path: url.pathname, query: Object.fromEntries(url.searchParams), authorization: headers['authorization'] ?? null,
      idempotencyKey: headers['idempotency-key'] ?? null, headers, body: request.postData() ?? null, interviewId: decodeURIComponent(summaryPath(url.pathname)![1]!), status: 0,
    };
    this.calls.push(call);
    if (request.method() !== 'POST') return this.send(route, call, 404, { message: 'Not Found' }, false);
    if (!call.authorization || !JWT.test(call.authorization)) return this.send(route, call, 401, { message: 'Unauthorized' }, false);
    const next: NotesAnswer = this.answers.shift() ?? { status: 200, body: { status: 'DONE', summary: SUMMARY } };
    let a: Final;
    if ('hold' in next) {
      await new Promise<void>((go) => this.held.push(go));
      a = next.then ?? { status: 200, body: { status: 'DONE', summary: SUMMARY } };
    } else a = next;
    if ('abort' in a) { call.status = -1; return route.abort('internetdisconnected'); }
    return this.send(route, call, a.status, a.body ?? { error: 'Internal error' }, a.status !== 500);
  }

  private send(route: Route, call: NotesCall, status: number, body: unknown, checked: boolean): Promise<void> {
    call.status = status;
    if (checked) {
      const op = contract().doc.paths?.['/agent/v1/talentflow/interviews/{id}/notes-summary']?.post;
      const schema = op?.responses?.[String(status)]?.content?.['application/json']?.schema;
      if (!op) this.contractErrors.push('POST /agent/v1/talentflow/interviews/{id}/notes-summary: not in api/openapi.yaml');
      else if (!schema) this.contractErrors.push(`notes-summary ${status}: api/openapi.yaml describes no such answer`);
      else this.contractErrors.push(...contract().check(schema, body).map((p) => `notes-summary ${status}: ${p}`));
    }
    return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'private, no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  }
}

// ---------------------------------------------------------------- the scores answer with chosen comments

/** Per candidate: the entries (as ScoresFake takes them) and, per interview id, each vote's comment in order (null = no comment). */
type Commented = { entries: Entry[]; comments: Record<string, Array<string | null>> };
const scoresPath = (pathname: string) => /\/v1\/candidates\/([^/]+)\/scores$/.exec(pathname);

export class CommentsFake {
  readonly reads: string[] = [];
  readonly contractErrors: string[] = [];
  private readonly by = new Map<string, Commented>();
  private readonly held: Array<() => void> = [];
  private holdNext = 0;
  constructor(private readonly subOf: (email: string) => string | undefined, private readonly recruiter: Who) {}
  /** The candidate's scores entries, each vote's comment set as given (votes beyond the list keep ScoresFake's comment). */
  set(candidateId: string, entries: Entry[], comments: Record<string, Array<string | null>>): void { this.by.set(candidateId, { entries, comments }); }
  hold(): void { this.holdNext++; }
  release(): void { for (const go of this.held.splice(0)) go(); }
  get heldCount(): number { return this.held.length; }
  async install(context: BrowserContext): Promise<void> {
    await context.route((url) => !!scoresPath(url.pathname), (route) => this.handle(route));
  }
  private async handle(route: Route): Promise<void> {
    const request = route.request();
    const id = decodeURIComponent(scoresPath(new URL(request.url()).pathname)![1]!);
    const set = this.by.get(id);
    const auth = request.headers()['authorization'] ?? '';
    let sub: string | null = null;
    try { sub = JSON.parse(Buffer.from(auth.split('.')[1] ?? '', 'base64url').toString('utf8')).sub ?? null; } catch { sub = null; }
    // Only A's Recruiter on a candidate this fake was given; everything else is ScoresFake's (refusals, B, other callers).
    if (request.method() !== 'GET' || !set || !sub || sub !== this.subOf(this.recruiter.email)) return route.fallback();
    this.reads.push(id);
    if (this.holdNext > 0) { this.holdNext--; await new Promise<void>((go) => this.held.push(go)); }
    const body = {
      candidate_id: id, final_score: NEVER_S.finalScore,
      interviews: set.entries.map((e) => {
        const out = entryOut(e) as { interview_id: string; votes: Array<Record<string, unknown>> };
        const want = set.comments[e.interview_id];
        if (want) out.votes = out.votes.map((v, i) => (i < want.length ? { ...v, comment: want[i] } : v));
        return out;
      }),
    };
    const schema = contract().doc.paths?.['/v1/candidates/{id}/scores']?.get?.responses?.['200']?.content?.['application/json']?.schema;
    if (schema) this.contractErrors.push(...contract().check(schema, body).map((p) => `GET /v1/candidates/{id}/scores 200: ${p}`));
    return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'cache-control': 'private, no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  }
}

// ---------------------------------------------------------------- the fixture
type Fx = { notes: NotesFake | null; comments: CommentsFake | null };
export const test = base.extend<Fx>({
  notes: [
    async ({ context, scores }, use) => {
      if (ON_DEV) return use(null);
      void scores; // after every older fake
      const fake = new NotesFake();
      await fake.install(context);
      await use(fake);
      expect(fake.contractErrors, 'every summary answer matches api/openapi.yaml').toEqual([]);
    },
    { auto: true },
  ],
  comments: [
    async ({ context, cognito, scores }, use) => {
      if (ON_DEV) return use(null);
      void scores;
      const fake = new CommentsFake((email) => cognito!.subOf(email), WHO.recruiterA);
      await fake.install(context);
      await use(fake);
      expect(fake.contractErrors, 'every scores answer with chosen comments matches api/openapi.yaml').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect, main };

// ---------------------------------------------------------------- page helpers

/** D-T-7.S1: the button is the chosen card's button named W-16. */
export const buttonOf = (page: Page): Locator => chosenOf(page).getByRole('button', { name: NW.button, exact: true });
/** Any W-16 button anywhere in main (a button outside the chosen card is wrong too). */
export const anyButton = (page: Page): Locator => main(page).getByRole('button', { name: NW.button });
/** D-T-7.S2: the answer is the region named by the W-18 heading, inside the chosen card. */
export const answerOf = (page: Page): Locator => chosenOf(page).getByRole('region', { name: NW.heading, exact: true });
/** D-T-7.S3: the failure is the danger section message (role alert) with the W-18 failure line, inside the chosen card. */
export const failureOf = (page: Page): Locator => chosenOf(page).locator('.pp-section-message--danger').filter({ hasText: NW.failed });
/** The answer's body text as a person reads it. */
export async function answerText(page: Page): Promise<string> {
  return answerOf(page).locator('.pp-section-message__body').innerText();
}
/** Nothing of this card shows anywhere in main: no button, no answer, no failure. */
export async function nothingOfCard(page: Page, where: string): Promise<void> {
  await expect(anyButton(page), `${where}: no "${NW.button}" button`).toHaveCount(0);
  await expect(main(page).getByText(NW.heading, { exact: true }), `${where}: no "${NW.heading}"`).toHaveCount(0);
  await expect(main(page).getByText(NW.failed, { exact: true }), `${where}: no failure line`).toHaveCount(0);
}
/** Nothing of an answer or a failure shows (the button may). */
export async function noAnswer(page: Page, where: string, text = SUMMARY): Promise<void> {
  await expect(main(page).getByText(NW.heading, { exact: true }), `${where}: no "${NW.heading}"`).toHaveCount(0);
  await expect(main(page).getByText(NW.failed, { exact: true }), `${where}: no failure line`).toHaveCount(0);
  expect(await main(page).innerText(), `${where}: the summary text is gone`).not.toContain(text.slice(0, 30));
}
