import type { Page, Request, Response, Route } from '@playwright/test';
import { claimsOf } from '../nh-395-page/world';

/**
 * NH-416 (MT-09 sign-out follow-up), lock nh-416: the pieces the locked NH-412 world (support/nh-412/world.ts) and NH-395 step B
 * world (support/nh-395-page/world.ts) do not give, for the no-backend run. Nothing here changes a locked stand-in, and nothing here
 * calls AWS, Bedrock or any paid AI.
 *
 *  - ApiLog records every request the page sends to a stand-in API (a host ending .invalid, not counting preflights) with the
 *    person its token names (the `sub` claim), in order, so a test can ask whose token each call carried after a given moment.
 *  - CognitoLog records the answers Cognito gave on the page: the call, the flow, the status (400 is a refusal; spec check round 2:
 *    the stand-in records calls but not what it answered, and cognito-fake.ts is locked), and the ID token a renewal handed out.
 *  - staleSession() moves the page's clock on past the hour a sign-in lasts, without running the page's timers (T-416.2).
 *  - goInApp() moves to another page inside the app (the router, no page load), so the app reads its saved session there (T-416.3).
 *  - holdModulesOf() holds the first "company modules" call that carries one person's token until the test lets it go, then hands
 *    it on (route.fallback) to the modules stand-in, which answers it and every other call as usual (T-416.5).
 */

/** A call to one of our APIs (stand-ins on .invalid hosts). `sub` is the person its token names, null when it carries none. */
export type ApiCall = { n: number; method: string; path: string; sub: string | null; token: string | null };

export class ApiLog {
  readonly calls: ApiCall[] = [];
  track(page: Page): void {
    page.on('request', (r: Request) => {
      if (r.method() === 'OPTIONS') return;
      let url: URL;
      try { url = new URL(r.url()); } catch { return; }
      if (!/\.invalid$/.test(url.hostname)) return;
      const auth = r.headers()['authorization'] ?? null;
      const token = auth ? auth.replace(/^Bearer\s+/, '') : null;
      const claims = claimsOf(auth);
      const sub = typeof claims?.['sub'] === 'string' ? (claims['sub'] as string) : null;
      this.calls.push({ n: this.calls.length, method: r.method(), path: url.pathname, sub, token });
    });
  }
  /** A place in the log: the calls made from now on are `since(mark)`. */
  mark(): number { return this.calls.length; }
  since(mark: number): ApiCall[] { return this.calls.slice(mark); }
}

/** One answer Cognito gave on the page. */
export type CognitoAnswer = { target: string; flow: string | null; status: number; idToken: string | null };

const COGNITO = /^https:\/\/cognito-idp\.[a-z0-9-]+\.amazonaws\.com\/?(\?.*)?$/;
const isRenewal = (a: { target: string; flow: string | null }) => a.target === 'InitiateAuth' && /^REFRESH_TOKEN(_AUTH)?$/.test(a.flow ?? '');

export class CognitoLog {
  readonly answers: CognitoAnswer[] = [];
  private readonly pending: Promise<void>[] = [];
  track(page: Page): void {
    page.on('response', (res: Response) => {
      const req = res.request();
      if (req.method() !== 'POST' || !COGNITO.test(req.url())) return;
      const target = (req.headers()['x-amz-target'] ?? '').replace('AWSCognitoIdentityProviderService.', '');
      let flow: string | null = null;
      try { flow = String(JSON.parse(req.postData() ?? '{}')['AuthFlow'] ?? '') || null; } catch { /* not JSON */ }
      const entry: CognitoAnswer = { target, flow, status: res.status(), idToken: null };
      this.answers.push(entry);
      if (res.status() === 200 && isRenewal(entry)) {
        this.pending.push(res.json().then((b) => { entry.idToken = String(b?.AuthenticationResult?.IdToken ?? '') || null; }).catch(() => undefined));
      }
    });
  }
  /** A place in the log. */
  mark(): number { return this.answers.length; }
  /** The renewals (InitiateAuth with the refresh token) answered since `mark`. */
  renewalsSince(mark: number): CognitoAnswer[] { return this.answers.slice(mark).filter(isRenewal); }
  /** The InitiateAuth answers since `mark` that were refusals (status 400). */
  refusedSince(mark: number): CognitoAnswer[] { return this.answers.slice(mark).filter((a) => a.target === 'InitiateAuth' && a.status === 400); }
  /** Waits until the bodies of the answers seen so far have been read. */
  async settled(): Promise<void> { await Promise.all(this.pending); }
}

/** Sixty-one minutes: past the hour the stand-in's tokens last. */
const PAST_THE_HOUR = 61 * 60_000;

/**
 * The saved sign-in passes its hour: the page's clock jumps on 61 minutes, and no timer of the page runs for the jump. Needs
 * `page.clock.install()` before the first load. Done only once the page is up (T-416.2): a session already stale at load would be
 * renewed by the start-up check itself.
 */
export async function staleSession(page: Page): Promise<void> {
  const now = await page.evaluate(() => Date.now());
  await page.clock.setSystemTime(now + PAST_THE_HOUR);
}

/** Moves to `path` inside the app: the router's own move (as a back or forward does), no page load. */
export async function goInApp(page: Page, path: string): Promise<void> {
  await page.evaluate((to) => {
    history.pushState(history.state, '', to);
    dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
  }, path);
}

const MODULES = (url: URL) => /\.invalid$/.test(url.hostname) && /\/v1\/company\/modules$/.test(url.pathname);

/**
 * Holds the first GET "company modules" call that carries `sub`'s token until `release()` is called, then hands it on to the
 * modules stand-in (route.fallback). Every other call (another person's, a preflight, a later call) is handed on at once.
 * `seen()` is true once the held call has come in.
 */
export async function holdModulesOf(page: Page, sub: string): Promise<{ seen: () => boolean; release: () => void }> {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let taken = false;
  const handler = async (route: Route) => {
    const request = route.request();
    if (!taken && request.method() === 'GET' && claimsOf(request.headers()['authorization'])?.['sub'] === sub) {
      taken = true;
      await gate;
    }
    await route.fallback().catch(() => undefined);
  };
  await page.route(MODULES, handler);
  return { seen: () => taken, release };
}
