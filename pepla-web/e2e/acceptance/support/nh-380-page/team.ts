import type { BrowserContext, Locator, Page, Route } from '@playwright/test';
import { ON_DEV, expect } from '../fixtures';
import { contract } from '../rec-ui/harness';
import { MGR, test as managerTest } from '../nh-301-b/world';

/**
 * NH-380 step B (ER-16) · My team: the words, a stand-in of step A's route and the page helpers of nh-380-page.spec.ts (lock
 * acceptance-lock/nh-380-page). Spec: onboarding-cards/specs/NH-380.md, D-380.12 to D-380.16, section 4 and "Step B" (AC-10 to AC-16).
 * Choices where the spec is silent: cards/nh-380-page.md (T-380B.x).
 *
 * The stand-in answers GET /v1/me/team as lambda/getMyTeam does (step A, in develop since PR 886; contract: api/openapi.yaml MyTeam):
 *   no token 401; not a manager's ID token 403 { error: 'Forbidden' }; nobody linked 200 { found: false, people: [], capped: false };
 *   else the caller's own team, in the order the test gives it (the server's order). A test can queue failures and hold a person's answers.
 * It goes in after the older stand-ins on the same browser context, so it answers this route first and no older file moves.
 * Nothing here calls Bedrock or any paid AI. Every company, person and email is invented.
 */

// ---------------------------------------------------------------- the words (spec section 4; W-380.1 to W-380.4 are "to confirm")
export const TW = {
  /** W-380.1 */ title: 'My team',
  /** W-380.2, screen reader only */ loading: 'Loading your team',
  /** W-380.3 */ empty: 'No one in your team yet',
  /** W-380.4 */ failed: 'Your team could not be loaded.',
  tryAgain: 'Try again',
  noRecord: "We can't find your record. Ask your HR team.",
  records: 'Records',
  tile: 'Employee Records',
  myDetails: 'My details',
  columns: ['Name', 'Job title', 'Email', 'Status', 'Start date'],
  count: (n: number) => (n === 1 ? '1 person' : `${n} people`),
  refused: "This account can't use Naleko People yet. Ask your HR team.",
  /** W-395.1, the frame's own notice on every manager page of a paused company. */
  paused: 'Your company is paused. You can look at and export your records. To change anything, contact us.',
} as const;
export const TEAM = '/team';

// ---------------------------------------------------------------- the people
export type Status = 'NEW' | 'ACTIVE' | 'ON_NOTICE';
export type TeamPerson = { first_name: string | null; last_name: string | null; preferred_name: string | null; job_title: string | null; email: string | null; status: Status; start_date: string | null };
const p = (first_name: string | null, last_name: string | null, preferred_name: string | null, job_title: string | null, email: string | null, status: Status, start_date: string | null): TeamPerson =>
  ({ first_name, last_name, preferred_name, job_title, email, status, start_date });

/**
 * Sipho Ndlovu's team, in the server's order (last name by code unit, then first name): a missing last name is first and "de Beer" is last.
 * No column is in order on its own and a sort by what the screen shows gives another order, so a page that sorts again is seen.
 */
export const TEAM_A: TeamPerson[] = [
  p('Nomsa', null, null, null, null, 'ACTIVE', null),
  p('Zanele', 'Abrahams', null, 'Driver', 'zanele.abrahams@sunbird-bakery.co.za', 'NEW', '2027-01-11'),
  p('Thandiwe', 'Mokoena', 'Thandi', 'Senior Sales Consultant', 'thandi.mokoena@sunbird-bakery.co.za', 'ACTIVE', '2025-03-01'),
  p('Bongani', 'Zulu', null, 'Baker', 'bongani.zulu@sunbird-bakery.co.za', 'ON_NOTICE', '2019-12-31'),
  p('Anna', 'de Beer', null, 'Cashier', 'anna.debeer@sunbird-bakery.co.za', 'ACTIVE', '2024-07-15'),
];
/** The same five as the page shows them: name (preferred, else first, then last), job title, email, status word, start date. Missing is blank. */
export const ROWS_A: string[][] = [
  ['Nomsa', '', '', 'Active', ''],
  ['Zanele Abrahams', 'Driver', 'zanele.abrahams@sunbird-bakery.co.za', 'New employee', '11 Jan 2027'],
  ['Thandi Mokoena', 'Senior Sales Consultant', 'thandi.mokoena@sunbird-bakery.co.za', 'Active', '1 Mar 2025'],
  ['Bongani Zulu', 'Baker', 'bongani.zulu@sunbird-bakery.co.za', 'On notice', '31 Dec 2019'],
  ['Anna de Beer', 'Cashier', 'anna.debeer@sunbird-bakery.co.za', 'Active', '15 Jul 2024'],
];
/** Company B's manager, Lindiwe Peters, has one person. */
export const TEAM_B: TeamPerson[] = [p('Hlengiwe', 'Sibiya', null, 'Dispatch clerk', 'hlengiwe.sibiya@umoya-water.co.za', 'ACTIVE', '2026-02-02')];
export const ROWS_B: string[][] = [['Hlengiwe Sibiya', 'Dispatch clerk', 'hlengiwe.sibiya@umoya-water.co.za', 'Active', '2 Feb 2026']];
/** Exactly 60 characters, with no hyphen or space to break at. */
export const LONG_EMAIL = 'nomathembakhanyisile.vanderwesthuizenmokoena@sunbirdbaker.co';

// ---------------------------------------------------------------- the stand-in of GET /v1/me/team
export type TeamCall = { method: string; url: string; path: string; search: string; body: string | null; email: string | null; status: number };
export type Refusal = { status: number; body?: unknown } | 'offline' | 'not-json';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, OPTIONS' };
export const isTeamPath = (path: string): boolean => /\/v1\/me\/team(\/|$)/.test(path);

function claimsOf(authorization: string | undefined): Record<string, unknown> | null {
  const m = /^Bearer (eyJ[\w-]+)\.(eyJ[\w-]+)\.[\w-]*$/.exec(authorization ?? '');
  if (!m) return null;
  try { return JSON.parse(Buffer.from(m[2]!, 'base64url').toString('utf8')) as Record<string, unknown>; } catch { return null; }
}

export class TeamFake {
  readonly calls: TeamCall[] = [];
  readonly contractErrors: string[] = [];
  /** Each manager's team by email. Nobody here: no record is linked to that sign-in. */
  readonly teams = new Map<string, TeamPerson[]>();
  capped = false;
  /** The next answers fail like this, one each. */
  readonly refusals: Refusal[] = [];
  private readonly holding = new Set<string>();
  private readonly held: Array<{ email: string; go: () => void }> = [];

  /** Hold this person's answers until release(email). */
  hold(email: string): void { this.holding.add(email); }
  release(email: string): void {
    this.holding.delete(email);
    for (const h of this.held.filter((x) => x.email === email)) { this.held.splice(this.held.indexOf(h), 1); h.go(); }
  }
  heldFor(email: string): number { return this.held.filter((h) => h.email === email).length; }
  callsOf(email: string): TeamCall[] { return this.calls.filter((c) => c.email === email); }

  async install(context: BrowserContext): Promise<void> { await context.route((url) => isTeamPath(url.pathname), (route) => this.answer(route)); }

  private async answer(route: Route): Promise<void> {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const url = new URL(req.url());
    const claims = claimsOf((await req.allHeaders())['authorization']);
    const email = typeof claims?.['email'] === 'string' ? claims['email'] : null;
    const call: TeamCall = { method: req.method(), url: req.url(), path: url.pathname, search: url.search, body: req.postData(), email, status: 0 };
    this.calls.push(call);
    const send = (status: number, body: unknown): Promise<void> => {
      call.status = status;
      const schema = contract().doc.paths?.['/v1/me/team']?.get?.responses?.[String(status)]?.content?.['application/json']?.schema;
      if (schema) this.contractErrors.push(...contract().check(schema, body).map((x) => `GET /v1/me/team ${status}: ${x}`));
      return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    };
    // What the answer will be is settled now, before any hold: a held answer is the one the server had made for that person then.
    const refusal = this.refusals.shift();
    const team = email ? this.teams.get(email) : undefined;
    const answer = team ? { found: true, people: structuredClone(team), capped: this.capped } : { found: false, people: [], capped: false };
    if (email && this.holding.has(email)) await new Promise<void>((go) => this.held.push({ email, go }));
    if (!claims) return send(401, { message: 'Unauthorized' });
    if (req.method() !== 'GET' || url.pathname !== '/v1/me/team') return send(404, { message: 'Not Found' });
    const groups = Array.isArray(claims['cognito:groups']) ? (claims['cognito:groups'] as string[]) : [];
    if (claims['token_use'] !== 'id' || !groups.includes('manager')) return send(403, { error: 'Forbidden' });
    if (refusal === 'offline') { call.status = -1; return route.abort('internetdisconnected'); }
    if (refusal === 'not-json') { call.status = 200; return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'text/html' }, body: '<!doctype html><title>Naleko</title>' }); }
    if (refusal) return send(refusal.status, refusal.body ?? { error: 'Something went wrong' });
    return send(200, answer);
  }
}

type Fx = { team: TeamFake | null };
export const test = managerTest.extend<Fx>({
  team: [
    async ({ context, mgr }, use) => {
      if (ON_DEV) return use(null);
      void mgr; // after the older stand-ins, so this route is answered here first
      const fake = new TeamFake();
      fake.teams.set(MGR.a.email, structuredClone(TEAM_A));
      fake.teams.set(MGR.b.email, structuredClone(TEAM_B));
      await fake.install(context);
      await use(fake);
      expect(fake.contractErrors, 'every answer of the team stand-in matches api/openapi.yaml').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

// ---------------------------------------------------------------- reading the page
export const main = (page: Page): Locator => page.locator('main');
export const squeeze = (s: string): string => s.replace(/[\s\u00a0\u202f]+/g, ' ').trim();
export const said = (page: Page, words: string): Locator => main(page).getByText(words, { exact: true });
export const tableRows = (page: Page): Locator => main(page).locator('table tbody tr');
export const tryAgain = (page: Page): Locator => main(page).getByRole('button', { name: TW.tryAgain, exact: true });
export const sidebar = (page: Page): Locator => page.locator('pp-side-navigation');
/** The sidebar entries under the group "Records" (the design system names each list by its heading). */
export const recordsEntries = (page: Page): Locator => sidebar(page).getByRole('list', { name: TW.records, exact: true }).getByRole('link');
/** The top bar's home link. The design system draws it on a phone only; at 1280 it is in the page but not shown, so there only its address is read. */
export const homeLink = (page: Page): Locator => page.locator('pp-top-navigation').locator('.pp-top-navigation__brand a, a.pp-top-navigation__brand');

/** Each row's cells as a person reads them: the avatar's initials are decoration (hidden from screen readers) and are left out. */
export async function readTable(page: Page): Promise<{ head: string[]; rows: string[][] }> {
  const got = await main(page).locator('table').evaluate((t) => {
    const words = (e: Element): string => { const c = e.cloneNode(true) as Element; c.querySelectorAll('[aria-hidden="true"], svg').forEach((x) => x.remove()); return c.textContent ?? ''; };
    return { head: [...t.querySelectorAll('thead th')].map(words), rows: [...t.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td, th')].map(words)) };
  });
  return { head: got.head.map(squeeze), rows: got.rows.map((r) => r.map(squeeze)) };
}

/** Every piece of text in the main area, seen or read out: text, labels, titles, alternative texts and placeholders. Decoration is left out. */
export async function everyWord(page: Page): Promise<string[]> {
  const got = await main(page).evaluate((root) => {
    const out: string[] = [];
    const hidden = (e: Element | null): boolean => !!e?.closest('[aria-hidden="true"], svg, script, style');
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) if (!hidden(n.parentElement)) out.push(n.textContent ?? '');
    for (const e of [root, ...root.querySelectorAll('*')]) if (!hidden(e)) for (const a of ['aria-label', 'aria-description', 'title', 'alt', 'placeholder']) { const v = e.getAttribute(a); if (v) out.push(v); }
    return out;
  });
  return got.map(squeeze).filter(Boolean);
}
/** No word on the page but the spec's own and the values of the rows. */
export async function onlyTheseWords(page: Page, allowed: readonly string[], when: string): Promise<void> {
  // NH-453: read again until the page has settled. After Try again the old screen can still be showing for a moment, then the loading words, then the
  // answer; one read in between caught "Loading your team". A word that stays on the page still fails when the time is up.
  await expect.poll(async () => (await everyWord(page)).filter((w) => !allowed.includes(w)), { message: `${when}: no word but the spec's and the rows' own values`, timeout: 10_000 }).toEqual([]);
}
/** Nothing in the main area can be pressed, typed in or followed. */
export async function nothingOpens(page: Page): Promise<void> {
  await expect(main(page).locator('a, button, input, select, textarea, summary, [role="button"], [role="link"], [role="checkbox"], [role="menuitem"], [contenteditable="true"], tr[tabindex], td[tabindex]'), 'no link, button or field on the page').toHaveCount(0);
}

/** The element is on screen, inside the width, and a person sees it: its middle is not covered (the top bar included). */
export async function inSight(page: Page, l: Locator, what: string): Promise<void> {
  await l.scrollIntoViewIfNeeded();
  await expect(l, what).toBeVisible();
  const b = (await l.boundingBox())!;
  const bar = (await page.locator('pp-top-navigation').boundingBox())!;
  const width = page.viewportSize()!.width;
  expect(b.y, `${what}: not under the top bar`).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
  expect(b.x, `${what}: not off the left edge`).toBeGreaterThanOrEqual(-1);
  expect(b.x + b.width, `${what}: not off the right edge`).toBeLessThanOrEqual(width + 1);
  const covered = await l.evaluate((e) => {
    const range = document.createRange(); range.selectNodeContents(e);
    const r = [...range.getClientRects()].find((x) => x.width > 0 && x.height > 0) ?? e.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return !top || !(e === top || e.contains(top) || top.contains(e));
  });
  expect(covered, `${what}: not covered`).toBe(false);
}
export const sideways = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Text of the table that is cut: outside its cell, outside the screen, or in a box that hides or scrolls what does not fit. */
export async function cutText(page: Page): Promise<string[]> {
  return main(page).locator('table').evaluate((t) => {
    const out: string[] = [];
    const walk = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const text = (n.textContent ?? '').trim();
      const cell = n.parentElement?.closest('tbody td, tbody th');
      if (!text || !cell || n.parentElement!.closest('[aria-hidden="true"]')) continue;
      const range = document.createRange(); range.selectNodeContents(n);
      const box = cell.getBoundingClientRect();
      const bad = [...range.getClientRects()].some((r) => r.right > box.right + 1 || r.left < box.left - 1 || r.right > innerWidth + 1 || r.left < -1);
      let clipped = false;
      for (let e: Element | null = n.parentElement; e && e !== document.body; e = e.parentElement) if (getComputedStyle(e).overflowX !== 'visible' && e.scrollWidth > e.clientWidth + 1) clipped = true;
      if (bad || clipped) out.push(text);
    }
    return out;
  });
}
