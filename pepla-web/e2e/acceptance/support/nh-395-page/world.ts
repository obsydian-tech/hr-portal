import type { BrowserContext, Locator, Page, Request, Route } from '@playwright/test';
import { expect } from '@playwright/test';
import type { CognitoFake } from '../cognito-fake';

/**
 * NH-395 (MT-09) step B, lock nh-395-page: the paused company as the app sees it, for the no-backend run.
 *
 *  - PauseFake answers GET <employees API>/v1/company, "my company", on the PAGE (so it answers before every context route,
 *    including support/nh-392/colour-fake.ts and the fixtures' default name): { name, paused } of the caller's company. Who is in
 *    which company is told with assign(); the call tells people apart by the sub in its token (nobody assigned is company A).
 *  - markTokens() makes the Cognito stand-in put the paused mark (step A, D-395.1: company_paused "true", a string) in the ID and
 *    access tokens it issues, for sign-in and for refresh alike, whenever `marked(email)` says so at that moment. It changes
 *    nothing else in the tokens. It wraps the stand-in's own token maker, so the tokens stay the stand-in's.
 *  - Traffic records every request to the stand-in APIs (hosts ending .invalid): method, path, and the paused mark of the token it
 *    carried, so a test can say "no write was sent" and "this call used the new token".
 *
 * Nothing here calls AWS, Bedrock or any paid AI.
 */

export type Company = 'A' | 'B';

/** The words (spec NH-395 section 7). Taken as written; rule 7a for screen text. */
export const W = {
  staff: 'Your company is paused. You can look at and export your records. To change anything, contact us.', // W-395.1
  employee: 'Changes are switched off for now.', // W-395.2
  outsiderHeading: 'This page is not available', // W-395.3
  outsiderLine: 'Ask the person who sent you the link.', // W-395.4
};
/** The server's refusal for a write while paused (step A, D-395.2). */
export const PAUSED_BODY = { error: 'Company paused' };

/** The paused mark as step A writes it. */
export const MARK = 'company_paused';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, idempotency-key',
  'access-control-allow-methods': 'GET, OPTIONS',
};

export function claimsOf(token: string | null | undefined): Record<string, unknown> | null {
  try {
    const t = String(token ?? '').replace(/^Bearer\s+/, '');
    return JSON.parse(Buffer.from(t.split('.')[1] ?? '', 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}
/** True when the token carries the paused mark exactly as step A writes it. */
export const markedToken = (token: string | null | undefined): boolean => claimsOf(token)?.[MARK] === 'true';

export class PauseFake {
  readonly calls: Array<{ sub: string | null; company: Company; marked: boolean; at: number }> = [];
  /** Each company's answer. A test flips `paused` to pause or lift. */
  readonly answers: Record<Company, { name: string; paused: boolean }> = {
    A: { name: 'Kestrel Freight (Pty) Ltd', paused: true },
    B: { name: 'Umoya Water Co', paused: false },
  };
  private readonly companies = new Map<string, Company>();

  constructor(private readonly subOf: (email: string) => string | undefined) {}

  assign(email: string, company: Company): void { this.companies.set(email.toLowerCase(), company); }
  companyOf(email: string): Company { return this.companies.get(email.toLowerCase()) ?? 'A'; }
  pausedFor(email: string): boolean { return this.answers[this.companyOf(email)].paused; }

  async install(page: Page): Promise<void> {
    await page.route((url) => /\.invalid$/.test(url.hostname) && /\/v1\/company\/?$/.test(url.pathname), (route) => this.answer(route));
  }

  private companyOfSub(sub: string | null): Company {
    if (sub) for (const [email, c] of this.companies) if (this.subOf(email) === sub) return c;
    return 'A';
  }

  private async answer(route: Route): Promise<void> {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const auth = request.headers()['authorization'] ?? null;
    const claims = claimsOf(auth);
    const sub = typeof claims?.['sub'] === 'string' ? (claims['sub'] as string) : null;
    const company = this.companyOfSub(sub);
    this.calls.push({ sub, company, marked: markedToken(auth), at: Date.now() });
    if (!auth || !claims) return reply(route, 401, { message: 'Unauthorized' });
    if (request.method() !== 'GET') return reply(route, 404, { message: 'Not Found' });
    return reply(route, 200, { ...this.answers[company] });
  }
}

function reply(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'private, no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => undefined);
}

/**
 * From now on the Cognito stand-in puts company_paused "true" in each ID and access token it issues while `marked(email)` is true
 * (sign-in and refresh alike), and no such claim otherwise. Returns a list of what it issued, in order.
 */
export function markTokens(cognito: CognitoFake, marked: (email: string) => boolean): Array<{ email: string; marked: boolean; refresh: boolean; idToken: string }> {
  const issued: Array<{ email: string; marked: boolean; refresh: boolean; idToken: string }> = [];
  const fake = cognito as unknown as { tokens: (account: { email: string }, clientId: string, withRefresh: boolean) => Record<string, unknown> };
  const own = fake.tokens.bind(cognito);
  fake.tokens = (account, clientId, withRefresh) => {
    const r = own(account, clientId, withRefresh);
    const on = marked(account.email);
    if (on) {
      r['IdToken'] = withClaim(String(r['IdToken']));
      r['AccessToken'] = withClaim(String(r['AccessToken']));
    }
    issued.push({ email: account.email.toLowerCase(), marked: on, refresh: !withRefresh, idToken: String(r['IdToken']) });
    return r;
  };
  return issued;
}

function withClaim(jwt: string): string {
  const [head, body, sig] = jwt.split('.');
  const payload = JSON.parse(Buffer.from(body ?? '', 'base64url').toString('utf8'));
  payload[MARK] = 'true';
  return `${head}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${sig}`;
}

/** The refreshes the app asked Cognito for (InitiateAuth with the refresh token flow), in order. */
export function refreshes(cognito: CognitoFake): number {
  return cognito.calls.filter((c) => c.target === 'InitiateAuth' && /^REFRESH_TOKEN(_AUTH)?$/.test(String(c.body['AuthFlow'] ?? ''))).length;
}

export type ApiRequest = { method: string; host: string; path: string; marked: boolean; hasToken: boolean; at: number };

/** Every request the page sends to a stand-in API (a host ending .invalid), not counting preflights. */
export class Traffic {
  readonly seen: ApiRequest[] = [];
  track(target: Page | BrowserContext): void {
    target.on('request', (r: Request) => {
      if (r.method() === 'OPTIONS') return;
      let url: URL;
      try { url = new URL(r.url()); } catch { return; }
      if (!/\.invalid$/.test(url.hostname)) return;
      const auth = r.headers()['authorization'];
      this.seen.push({ method: r.method(), host: url.hostname, path: url.pathname, marked: markedToken(auth), hasToken: !!auth, at: Date.now() });
    });
  }
  /**
   * The requests that change something. Looking stays allowed: GET, and the Show and proof-link reads (POST .../reveal,
   * POST .../proof-link on a request), spec D-395.6.
   */
  writes(since = 0): ApiRequest[] {
    return this.seen.slice(since).filter((r) => r.method !== 'GET' && r.method !== 'HEAD' && !/\/reveal$/.test(r.path) && !/\/requests\/[^/]+\/proof-link$/.test(r.path));
  }
}

/**
 * The control is switched off: not shown, or disabled (disabled or aria-disabled), and a forced press on it sends nothing to any
 * API, opens no dialog and leaves the page where it is.
 */
export async function off(page: Page, traffic: Traffic, control: Locator, what: string): Promise<void> {
  const n = await control.count();
  if (n === 0) return;
  for (let i = 0; i < n; i++) {
    const c = control.nth(i);
    if (!(await c.isVisible())) continue;
    await expect(c, `${what} (${i + 1} of ${n}): switched off while paused`).toBeDisabled();
    const before = traffic.seen.length;
    const url = page.url();
    const dialogs = await page.getByRole('dialog').count();
    await c.click({ force: true, timeout: 3_000 }).catch(() => undefined);
    await page.waitForTimeout(400);
    expect(traffic.writes(before).map((r) => `${r.method} ${r.path}`), `${what}: a press sends nothing`).toEqual([]);
    expect(page.url(), `${what}: a press goes nowhere`).toBe(url);
    expect(await page.getByRole('dialog').count(), `${what}: a press opens nothing`).toBeLessThanOrEqual(dialogs);
  }
}

/** The element is visible, not cut off sideways, not under the top bar, and nothing covers its middle. */
export async function inReach(page: Page, el: Locator, what: string): Promise<void> {
  await expect(el, `${what}: on the page`).toHaveCount(1);
  await el.scrollIntoViewIfNeeded();
  await expect(el, `${what}: visible`).toBeVisible();
  const box = (await el.boundingBox())!;
  const width = page.viewportSize()?.width ?? 1280;
  expect(box.x, `${what}: not cut off on the left`).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width, `${what}: not cut off on the right`).toBeLessThanOrEqual(width + 1);
  const nav = page.locator('pp-top-navigation');
  const bar = (await nav.count()) ? await nav.first().boundingBox() : null;
  if (bar && !(await el.evaluate((n) => !!n.closest('pp-top-navigation')))) {
    const under = box.y < bar.y + bar.height - 1 && box.y + box.height > bar.y + 1;
    expect(under, `${what}: not under the top bar`).toBe(false);
  }
  expect(await el.evaluate((n) => { const r = n.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 12)); return !!t && (t === n || n.contains(t)); }), `${what}: not covered or clipped`).toBe(true);
}
