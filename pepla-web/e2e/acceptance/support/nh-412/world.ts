import type { Page, Route } from '@playwright/test';
import { expect } from '@playwright/test';
import { avatarButton } from '../fixtures';
import { PAUSED_BODY, type PauseFake, claimsOf } from '../nh-395-page/world';
import { SHADES } from '../nh-392/shades';

/**
 * NH-412 (MT-09 screens follow-up), lock nh-412: the pieces the NH-395 step B world (support/nh-395-page/world.ts, locked) does
 * not give, for the no-backend run. Nothing here calls AWS, Bedrock or any paid AI.
 *
 *  - MyCompany answers GET <employees API>/v1/company ("my company") on the PAGE, after the NH-395 step B stand-in, so it answers
 *    first: the caller's company's name and paused flag (read from that stand-in, so a test pauses the same way) and a colour per
 *    company (spec A-1: the NH-395 stand-in answers no colour, so a colour carried from one person to the next could never show).
 *    One company's read can be made to fail (500).
 *  - refuse() answers one write on the page with a status and body (the 403 "Company paused" of step A, another 403, a 500), and
 *    counts the writes it answered. Preflights are answered so the browser sends the write.
 *  - cognitoKeys() lists the Cognito library's keys in local storage, by kind (token keys, the "last signed-in person" key).
 *  - signOutHere() signs out from the account menu: inside the app, no page load, so a renewal already on its way keeps running.
 */

export type Co = 'A' | 'B';

/** The colours the companies are drawn in (from NH-392's shades: real server answers). A and B always differ. */
export const COLOUR: Record<Co, string> = { A: '00668D', B: '936F0F' };
const colourOf = (hex: string) => { const s = SHADES[hex]!; return { use: s.use, light: { ...s.light }, dark: { ...s.dark } }; };
export const rgbOf = (hex: string): string => `rgb(${[0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, idempotency-key',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
};
function reply(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'private, no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => undefined);
}

export class MyCompany {
  /** A company whose "my company" read answers 500. */
  readonly failing = new Set<Co>();
  readonly reads: Array<{ company: Co; at: number }> = [];

  constructor(private readonly pause: PauseFake, private readonly subOf: (email: string) => string | undefined, private readonly people: () => string[]) {}

  async install(page: Page): Promise<void> {
    await page.route((url) => /\.invalid$/.test(url.hostname) && /\/v1\/company\/?$/.test(url.pathname), (route) => this.answer(route));
  }

  private companyOfSub(sub: string | null): Co {
    if (sub) for (const email of this.people()) if (this.subOf(email) === sub) return this.pause.companyOf(email);
    return 'A';
  }

  private async answer(route: Route): Promise<void> {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const claims = claimsOf(request.headers()['authorization']);
    if (!claims) return reply(route, 401, { message: 'Unauthorized' });
    if (request.method() !== 'GET') return reply(route, 404, { message: 'Not Found' });
    const company = this.companyOfSub(typeof claims['sub'] === 'string' ? (claims['sub'] as string) : null);
    this.reads.push({ company, at: Date.now() });
    if (this.failing.has(company)) return reply(route, 500, { message: 'Internal server error' });
    return reply(route, 200, { ...this.pause.answers[company], colour: colourOf(COLOUR[company]) });
  }
}

/** The answer a refused write gets. */
export type Refusal = { status: number; body: unknown };
export const PAUSED: Refusal = { status: 403, body: PAUSED_BODY };
/** Another 403 (not a pause): the page keeps what it does today. Test data, not screen words. */
export const OTHER_403: Refusal = { status: 403, body: { error: 'Not allowed for this account' } };
export const SERVER_500: Refusal = { status: 500, body: { message: 'Internal server error' } };

/** Answers every `method` request to a .invalid API path matching `path` with `answer`, on the page. Returns a counter. */
export async function refuse(page: Page, method: string, path: RegExp, answer: Refusal): Promise<{ count: () => number; stop: () => Promise<void> }> {
  let n = 0;
  const match = (url: URL) => /\.invalid$/.test(url.hostname) && path.test(url.pathname);
  const handler = (route: Route) => {
    const m = route.request().method();
    if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (m !== method) return route.fallback();
    n++;
    return reply(route, answer.status, answer.body);
  };
  await page.route(match, handler);
  return { count: () => n, stop: () => page.unroute(match, handler) };
}

/** The Cognito library's keys in local storage: token keys (id, access, refresh) by user name, and the "last signed-in person". */
export async function cognitoKeys(page: Page): Promise<{ tokens: Array<{ user: string; kind: string }>; last: string[] }> {
  return page.evaluate(() => {
    const tokens: Array<{ user: string; kind: string }> = [];
    const last: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) ?? '';
      if (!k.startsWith('CognitoIdentityServiceProvider.')) continue;
      const parts = k.split('.');
      const kind = parts[parts.length - 1]!;
      if (kind === 'LastAuthUser') last.push(localStorage.getItem(k) ?? '');
      else if (['idToken', 'accessToken', 'refreshToken'].includes(kind)) tokens.push({ user: parts.slice(2, -1).join('.'), kind });
    }
    return { tokens, last };
  });
}

/** Signs out from the account menu: no page load. Ends on the sign-in page. */
export async function signOutHere(page: Page): Promise<void> {
  await avatarButton(page).click();
  await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
  await expect(page, 'signed out: the sign-in page').toHaveURL(/\/sign-in(\?.*)?$/, { timeout: 15_000 });
}
