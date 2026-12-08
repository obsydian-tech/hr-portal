import type { BrowserContext, Page, Request, Route } from '@playwright/test';
import type { MeFake, Person } from '../onb-05/me-fake';
import type { StepCode } from '../onb-19/step-me';

/**
 * NH-334: what the tests watch and steer around an upload. Nothing here changes a locked fake: ONB-05's `me` stand-in
 * and ONB-06's documents stand-in are used as they are, with one wrapper on `me.answer` (the same way ONB-19's
 * step-me.ts adds `step`) and a few routes of this card's own, registered after the fakes so they run first and then
 * hand the request on with `route.fallback()`.
 */

/** One GET /v1/me as the browser sent it: when it left, whose token it carried, and every header. */
export type Ask = { at: number; email: string; headers: Record<string, string> };

const ME = /\/v1\/me$/;
const JWT = /^Bearer (eyJ[\w-]+)\.(eyJ[\w-]+)\.[\w-]*$/;
const S3 = /^https:\/\/[^/]+\.s3\.[a-z0-9-]+\.amazonaws\.com\//;

/** The email inside a Bearer token, lower case, or '' when there is none. */
export function emailOf(authorization: string | undefined): string {
  const m = JWT.exec(authorization ?? '');
  if (!m) return '';
  try {
    return String((JSON.parse(Buffer.from(m[2]!, 'base64url').toString('utf8')) as Record<string, unknown>)['email'] ?? '').trim().toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Every request the page sends, as it leaves the browser (the `request` event, so the time is the time it was sent):
 * the GET /v1/me asks, the S3 PUTs, the API calls by name, and every full page load of the main frame.
 */
export class Watch {
  readonly asks: Ask[] = [];
  readonly puts: number[] = [];
  /** Every call to an API: "METHOD path" (S3 PUTs as "PUT s3"), not the app itself, Cognito or the fonts. */
  readonly calls: Array<{ at: number; name: string; headers: Record<string, string> }> = [];
  /** Full document loads of the main frame (a `page.goto`, a reload, a link that leaves the app). */
  readonly loads: number[] = [];

  constructor(private readonly page: Page, private readonly appOrigin: string) {
    page.context().on('request', (r) => this.seen(r));
  }

  private seen(r: Request): void {
    const at = Date.now();
    const url = new URL(r.url());
    try {
      if (r.isNavigationRequest() && r.frame() === this.page.mainFrame()) this.loads.push(at);
    } catch {
      /* a request with no frame */
    }
    if (r.method() === 'OPTIONS') return;
    if (url.origin === this.appOrigin || !/^https?:$/.test(url.protocol)) return;
    if (/cognito-idp\.[a-z0-9-]+\.amazonaws\.com$/.test(url.hostname)) return;
    if (/(^|\.)fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) return;
    const headers = r.headers();
    if (S3.test(r.url())) {
      if (r.method() === 'PUT') this.puts.push(at);
      this.calls.push({ at, name: `${r.method()} s3`, headers });
      return;
    }
    this.calls.push({ at, name: `${r.method()} ${url.pathname}`, headers });
    if (r.method() === 'GET' && ME.test(url.pathname)) this.asks.push({ at, email: emailOf(headers['authorization']), headers });
  }

  /** The GET /v1/me asks sent at or after `from` (ms since the epoch). */
  asksFrom(from: number): Ask[] {
    return this.asks.filter((a) => a.at >= from);
  }

  /** When the last S3 PUT left the browser. */
  lastPut(): number {
    const t = this.puts.at(-1);
    if (t === undefined) throw new Error('no S3 PUT was sent');
    return t;
  }

  /** Full page loads at or after `from`. */
  loadsFrom(from: number): number {
    return this.loads.filter((t) => t >= from).length;
  }
}

/**
 * What the server says the step is, from a moment the test chooses. `then(steps, rest)`: the next GET /v1/me answers
 * get `steps` in order, and every one after them `rest`. Before `then` is called the person's own step is answered
 * (ONB-19's step-me.ts). A canned answer queued on `me.nextGets` (a 500, a 403, no answer) is used up by the ask it
 * answers and takes nothing from `steps`, as ONB-05's stand-in answers canned ones before it builds an answer.
 */
export class ServerStep {
  private queue: StepCode[] | null = null;
  private rest: StepCode | null = null;
  /** Every step this wrapper answered, in order. */
  readonly answered: StepCode[] = [];

  constructor(me: MeFake) {
    const base = me.answer.bind(me);
    me.answer = (who: Person) => {
      const answer = base(who);
      if (this.queue === null) return answer;
      const step = this.queue.shift() ?? this.rest!;
      this.answered.push(step);
      return { ...answer, step };
    };
  }

  then(steps: StepCode[], rest: StepCode): void {
    this.queue = [...steps];
    this.rest = rest;
  }

  /** Back to the person's own step. */
  off(): void {
    this.queue = null;
    this.rest = null;
  }
}

/**
 * GET /v1/me/documents does not answer while this holds it (the list "not ready" of AC-3). The returned function lets
 * every held ask through to ONB-06's stand-in (`answer`: true) or drops them (false), and stops holding.
 */
export async function holdDocumentsList(context: BrowserContext): Promise<(answer: boolean) => Promise<void>> {
  const held: Route[] = [];
  const handler = async (route: Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    held.push(route);
  };
  const match = (url: URL) => /\/v1\/me\/documents$/.test(url.pathname);
  await context.route(match, handler);
  return async (answer: boolean) => {
    await context.unroute(match, handler);
    for (const r of held.splice(0)) await (answer ? r.fallback() : r.abort('connectionrefused')).catch(() => undefined);
  };
}

/** Holds each GET /v1/me carrying `email`'s token for `ms` before the stand-in answers it (an answer that comes late). */
export async function slowFor(context: BrowserContext, email: string, ms: number): Promise<void> {
  await context.route(
    (url) => ME.test(url.pathname),
    async (route) => {
      const r = route.request();
      if (r.method() === 'GET' && emailOf(r.headers()['authorization']) === email.toLowerCase()) await new Promise((go) => setTimeout(go, ms));
      await route.fallback().catch(() => undefined);
    },
  );
}

/**
 * Notes, in the page itself, whether any of these ever appeared after `start()`: the connection message, a "Try again"
 * button, a loading skeleton of Today or My onboarding, or a refusal in the server's words. A MutationObserver sees a
 * state that comes and goes between two looks of the test. The page is never reloaded in these tests, so it stays.
 */
export const pageWatcher = {
  async start(page: Page, words: { offline: string; tryAgain: string; loading: string[]; refusals: string[] }): Promise<void> {
    await page.evaluate((w) => {
      const seen: string[] = [];
      (window as unknown as { __nh334: string[] }).__nh334 = seen;
      const look = () => {
        const text = document.body.textContent ?? '';
        const note = (what: string) => {
          if (!seen.includes(what)) seen.push(what);
        };
        if (text.includes(w.offline)) note(`the message "${w.offline}"`);
        for (const l of w.loading) if (text.includes(l)) note(`the skeleton "${l}"`);
        for (const r of w.refusals) if (text.includes(r)) note(`the refusal "${r}"`);
        for (const b of document.querySelectorAll('button, a')) if ((b.textContent ?? '').trim() === w.tryAgain) note(`a "${w.tryAgain}" button`);
      };
      new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true });
      look();
    }, words);
  },
  async seen(page: Page): Promise<string[]> {
    return page.evaluate(() => [...((window as unknown as { __nh334?: string[] }).__nh334 ?? ['(the watcher is gone: the page was reloaded)'])]);
  },
};
