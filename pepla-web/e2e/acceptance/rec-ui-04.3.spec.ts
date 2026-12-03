import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserContext, Locator, Page, Route } from '@playwright/test';
import { ON_DEV } from './support/fixtures';
import { forgetSignIn } from './support/sign-in-again';
import { closeNav, navItems, navLabels, openNav } from './support/mod-02/shell-snapshot';
import type { ModulesFake } from './support/mod-02/modules-fake';
import { companyIdIn, enter, quiet, requestProblems, signInAs, watchErrors, type Call, type Co, type Who } from './support/rec-ui/harness';
import {
  NAMES, NOTE, O, P, W, expect, isApprover, isRecruiter, main, norm, stateCard, test as base, type Offer, type OffersFake, type State,
} from './support/rec-ui-04/offers-fake';

/**
 * REC-05.3 · Approvers see that an offer is waiting for them: the screen lines (Jira NH-327, amber). Child lock
 * acceptance-lock/rec-05.3, with rec-05.3.spec.ts (the Lambda lines) and the one line of rec-05.spec.ts AC-12.
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-327.md (rules 1 to 7, AC-4 to AC-12), checked in NH-327-spec-check-r1.md and
 * -r2.md (round 2 notes for the test writer: own call log, keep the sign-in, role and module refusals, a one-time failure).
 * Notes and the test writer's choices: cards/rec-05.3.md.
 *
 * A new file, so the locked rec-ui-04.spec.ts, rec-ui-04.2.spec.ts and their support files stay as they are. It reads
 * support/rec-ui-04/offers-fake.ts, support/rec-ui/harness.ts, support/mod-02/shell-snapshot.ts and support/sign-in-again.ts, and
 * changes none of them. The locked offers fake has no `drafted_by_me` on its list rows and answers every row on one page, so this
 * file answers `GET /v1/offers` itself (the `listed` fixture below), from the fake's own rows, with `drafted_by_me` worked out as
 * the fake's one-offer answer does (`draftedByMe.get(id) ?? drafted_by === caller email`), honouring `state`, `candidate_id`, `limit`
 * and `nextToken`, 100 rows a page. Its route is registered after the locked fixture's, so it wins for that path; every other offers
 * route (and every preflight) still goes to the locked fake. It keeps the fake's refusals (no sign-in 401; no role or no Recruitment
 * module 403), checks every request against api/openapi.yaml, and keeps its own call log.
 *
 * AC-4 to AC-11 run in the no-backend run at 1280 and 390 (AC-10 at 390 only). AC-12 runs on pepla-dev only (@pepla-dev), once, at
 * 1280, judged after merge. Page time is 19 Nov 2026 10:00 in Johannesburg (the harness). No test calls Bedrock or any paid AI.
 *
 * Pinned by the test writer where the spec is silent (each in cards/rec-05.3.md):
 *  - D-T-5.3.3 A "waiting read" is a `GET /v1/offers` whose query has `state=WAITING_APPROVAL` and no `nextToken` (later pages of the
 *    same read carry `nextToken`). The Offers list's own load is a `GET /v1/offers` with no `state`.
 *  - D-T-5.3.4 The number is the design system's badge in the Offers entry (`.pp-side-navigation__count`): its text is the bare
 *    number and its spoken name (`aria-label`) is "{n} waiting". "No number" is no badge at all in the Offers entry.
 *  - D-T-5.3.5 "Navigating between other pages" is in-app: clicking sidebar entries and rows. A full page load starts the app again,
 *    which is a new sign-in in rule 3's sense.
 *  - D-T-5.3.6 After a failed waiting read the next read comes only at the next of rule 3's moments (no retry by itself).
 */

const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the fake API.');
const phone = () => test.info().project.name === 'phone-390';

// ---------------------------------------------------------------- this file's answer to GET /v1/offers

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, idempotency-key',
  'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
};
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;
const STATES: State[] = ['DRAFT', 'WAITING_APPROVAL', 'APPROVED', 'SENT', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'WITHDRAWN'];
const LIST_KEYS = ['state', 'candidate_id', 'limit', 'nextToken'];
const PAGE = 100;
type ListRefusal = { waiting: boolean; status?: number; abort?: boolean };

function subOfToken(authorization: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(authorization.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch {
    return null;
  }
}
const newestFirst = (x: Offer, y: Offer) => y.created_at.localeCompare(x.created_at) || y.offer_id.localeCompare(x.offer_id);
const tokenOf = (o: Offer) => Buffer.from(JSON.stringify({ c: o.created_at, o: o.offer_id })).toString('base64url');
function cursorOf(token: string): { c: string; o: string } | null {
  try {
    const v = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
    if (v && typeof v.c === 'string' && typeof v.o === 'string') return v;
  } catch { /* not a token */ }
  return null;
}

class ListAnswer {
  /** Every GET /v1/offers this file answered (preflights are not here: the locked fake answers them). */
  readonly calls: Call[] = [];
  /** Requests that do not match api/openapi.yaml, or carry a query key the list does not take (rec-ui-04 AC-2). */
  readonly problems: string[] = [];
  private readonly refusals: ListRefusal[] = [];
  private seq = 0;
  /** When true, the rows leave drafted_by_me off (a server that does not send it yet). */
  withoutFlag = false;

  constructor(private readonly fake: OffersFake, private readonly subOf: (email: string) => string | undefined, private readonly modulesOf: (co: Co) => string[], private readonly people: Who[]) {}

  async install(context: BrowserContext): Promise<void> {
    await context.route((url) => /\/v1\/offers$/.test(url.pathname), (route) => this.handle(route));
  }
  /** The next waiting read (or list load) is answered with this status, or dropped, once. */
  refuseOnce(r: ListRefusal): void { this.refusals.push(r); }
  /** Waiting reads: the first page of each (D-T-5.3.3). */
  waitingReads(): Call[] { return this.calls.filter((c) => c.query['state'] === 'WAITING_APPROVAL' && c.query['nextToken'] === undefined); }
  /** Every call that asked for waiting offers, later pages too. */
  waitingCalls(): Call[] { return this.calls.filter((c) => c.query['state'] === 'WAITING_APPROVAL'); }
  /** The Offers list's own loads (no state). */
  listLoads(): Call[] { return this.calls.filter((c) => c.query['state'] === undefined && c.query['nextToken'] === undefined); }

  private who(authorization: string): Who | null {
    const sub = subOfToken(authorization);
    return this.people.find((p) => sub && this.subOf(p.email) === sub) ?? null;
  }

  private async handle(route: Route): Promise<void> {
    const request = route.request();
    if (request.method() !== 'GET') return route.fallback();
    const url = new URL(request.url());
    const authorization = request.headers()['authorization'] ?? null;
    const who = authorization && JWT.test(authorization) ? this.who(authorization) : null;
    const call: Call = {
      seq: ++this.seq, method: 'GET', path: url.pathname, query: Object.fromEntries(url.searchParams), idempotencyKey: request.headers()['idempotency-key'] ?? null,
      body: null, authorization, email: who?.email ?? null, company: who?.company ?? null,
      raw: `GET ${url.pathname}${url.search}\n${JSON.stringify(request.headers())}\n`, status: 0,
    };
    this.calls.push(call);
    const waiting = call.query['state'] === 'WAITING_APPROVAL';
    const refusal = this.refusals.find((r) => r.waiting === waiting);
    if (refusal) {
      this.refusals.splice(this.refusals.indexOf(refusal), 1);
      if (refusal.abort) { call.status = -1; return route.abort('internetdisconnected'); }
      return this.send(route, call, refusal.status ?? 500, refusal.status === 403 ? { error: 'Forbidden' } : { error: 'Internal Server Error' });
    }
    if (!authorization || !JWT.test(authorization)) return this.send(route, call, 401, { message: 'Unauthorized' });
    if (!who) return this.send(route, call, 403, { error: 'Forbidden' });
    const wrong = [...requestProblems('GET', url.pathname, call.query), ...Object.keys(call.query).filter((k) => !LIST_KEYS.includes(k)).map((k) => `GET /v1/offers: the query key ${k} is not one the list takes`)];
    if (wrong.length) { this.problems.push(...wrong); return this.send(route, call, 400, { message: 'Bad request' }); }
    const recruiter = isRecruiter(who), approver = isApprover(who);
    if (!recruiter && !approver) return this.send(route, call, 403, { error: 'Forbidden' });
    if (!this.modulesOf(who.company).includes('recruitment')) return this.send(route, call, 403, { error: 'Forbidden' });
    const { state, candidate_id: candidate, limit, nextToken } = call.query;
    if (state !== undefined && !STATES.includes(state as State)) return this.send(route, call, 400, { error: 'Bad request', code: 'INVALID_FIELD', field: 'state' });
    let size = PAGE;
    if (limit !== undefined) {
      if (!/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > 100) return this.send(route, call, 400, { error: 'Bad request', code: 'INVALID_FIELD', field: 'limit' });
      size = Number(limit);
    }
    let rows = this.fake.offers.filter((o) => o.company === who.company && (recruiter || !!o.submitted_at) && (!state || o.state === state) && (!candidate || o.candidate_id === candidate)).sort(newestFirst);
    if (nextToken !== undefined) {
      const after = cursorOf(nextToken);
      if (!after) return this.send(route, call, 400, { error: 'Bad request', code: 'INVALID_FIELD', field: 'nextToken' });
      rows = rows.filter((o) => newestFirst(o, { created_at: after.c, offer_id: after.o } as Offer) > 0);
    }
    const page = rows.slice(0, size);
    return this.send(route, call, 200, { offers: page.map((o) => this.row(o, who)), ...(rows.length > size ? { nextToken: tokenOf(page.at(-1)!) } : {}) });
  }

  /** The list row of offers.mjs `listRow`, plus `drafted_by_me` (rule 1), as the locked fake's one-offer answer works it out. */
  private row(o: Offer, who: Who): Record<string, unknown> {
    const out: Record<string, unknown> = { offer_id: o.offer_id, candidate_id: o.candidate_id, candidate_name: o.candidate_name, role_title: o.role_title, state: o.state, expires_at: o.expiry_date };
    const back = o.approval_history.filter((a) => a.kind === 'SENT_BACK').at(-1);
    const name = o.approval?.approver_name ?? (o.state === 'DRAFT' ? back?.by_name : undefined);
    if (name) out['approver_name'] = name;
    if (!this.withoutFlag) out['drafted_by_me'] = this.fake.draftedByMe.get(o.offer_id) ?? o.drafted_by === who.email;
    return out;
  }

  private send(route: Route, call: Call, status: number, body: unknown): Promise<void> {
    call.status = status;
    return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'private, no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  }
}

type Fx3 = { listed: ListAnswer | null };
const test = base.extend<Fx3>({
  listed: [
    async ({ context, cognito, modules, offers }, use) => {
      if (ON_DEV) return use(null);
      const m = modules as ModulesFake;
      const l = new ListAnswer(offers!, (email) => cognito!.subOf(email), (co) => m.answers[co], Object.values(P));
      await l.install(context);
      await use(l);
      expect(l.problems, 'every list request matches api/openapi.yaml and carries only state, candidate_id, limit and nextToken').toEqual([]);
      expect(l.waitingCalls().filter((c) => Object.keys(c.query).some((k) => k !== 'state' && k !== 'nextToken')).map((c) => c.query), 'a waiting read carries only state (and nextToken on later pages)').toEqual([]);
      expect(l.calls.flatMap((c) => companyIdIn(c)), 'no list request names a company').toEqual([]);
    },
    { auto: true },
  ],
});

type Fx = { page: Page; signIn: Parameters<typeof enter>[1]; cognito: Parameters<typeof enter>[2]; modules: Parameters<typeof enter>[3]; hire: Parameters<typeof enter>[4]; offers: OffersFake | null; listed: ListAnswer | null };

// ---------------------------------------------------------------- helpers

const h1 = (page: Page): Locator => page.locator('main h1, main [role="heading"][aria-level="1"]').first();
const table = (page: Page): Locator => main(page).getByRole('table', { name: W.caption, exact: true });
const btn = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
/** The Offers entry in the sidebar, by its link. */
const offersEntry = (page: Page): Locator => page.locator('pp-side-navigation a.pp-side-navigation__item[href="/hire/offers"]');

async function as(fx: Fx, who: Who): Promise<void> {
  await enter(fx.page, fx.signIn, fx.cognito, fx.modules, fx.hire, who);
}
/** Forgets the sign-in inside the same test, the way the locked rec-ui-04 AC-5 does in the no-backend run. */
async function signOutQuietly(page: Page): Promise<void> {
  await page.context().clearCookies();
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
}

/** The Offers entry's number as the page draws it: text and spoken name, or null when there is no number (D-T-5.3.4). */
async function badge(page: Page): Promise<{ text: string; label: string | null } | null> {
  return page.evaluate(() => {
    const a = document.querySelector('pp-side-navigation a.pp-side-navigation__item[href="/hire/offers"]');
    const c = a?.querySelector('.pp-side-navigation__count');
    return c ? { text: (c.textContent ?? '').replace(/\s+/g, ' ').trim(), label: c.getAttribute('aria-label') } : null;
  });
}
const shows = (n: number) => ({ text: String(n), label: `${n} waiting` });
/** The Offers entry's own words: only "Offers", whatever the number is (no "0", no message). */
async function entryWords(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const a = document.querySelector('pp-side-navigation a.pp-side-navigation__item[href="/hire/offers"]');
    if (!a) return null;
    const c = a.cloneNode(true) as HTMLElement;
    c.querySelectorAll('.pp-side-navigation__count, svg').forEach((x) => x.remove());
    return (c.textContent ?? '').replace(/\s+/g, ' ').trim();
  });
}
/** Waits until the waiting reads have reached `n` and every answer is in, then the page is quiet. */
async function readsReach(page: Page, l: ListAnswer, n: number, what: string): Promise<void> {
  await expect.poll(() => l.waitingReads().length, { message: `${what}: ${n} waiting read(s)` }).toBe(n);
  await expect.poll(() => l.waitingCalls().every((c) => c.status !== 0), { message: `${what}: every waiting read answered` }).toBe(true);
  await quiet(page);
}
/** Clicks a sidebar entry by its words (the drawer is opened first on a phone). In-app: the app is not loaded again. */
async function clickNav(page: Page, label: string): Promise<void> {
  if ((await page.locator('pp-side-navigation').getAttribute('data-open')) !== 'true') await openNav(page);
  await navItems(page).filter({ has: page.locator('.pp-side-navigation__label', { hasText: new RegExp(`^${label}$`) }) }).click();
}
/** Opens Offers from the sidebar and waits for the list (or its empty line). */
async function openListFromNav(page: Page): Promise<void> {
  await clickNav(page, W.offers);
  await expect(page).toHaveURL(/\/hire\/offers$/);
  await expect(h1(page)).toHaveText(W.offers);
  await expect(table(page).or(main(page).getByText(W.empty, { exact: true }))).toBeVisible();
  await quiet(page);
}
/** The candidate names of the Offers table, in order, and each row's state word and lozenge classes. */
async function listRows(page: Page): Promise<Array<{ name: string; state: string; lozenge: string; href: string | null }>> {
  await expect(table(page)).toBeVisible();
  return table(page).evaluate((t) => {
    const heads = [...t.querySelectorAll('thead th')].map((th) => (th.textContent ?? '').replace(/\s+/g, ' ').trim());
    const col = (n: string) => heads.indexOf(n);
    const text = (td: Element | undefined) => {
      if (!td) return '';
      const c = td.cloneNode(true) as HTMLElement;
      c.querySelectorAll('[aria-hidden="true"], .pp-visually-hidden').forEach((x) => x.remove());
      return (c.textContent ?? '').replace(/[\s ]+/g, ' ').trim();
    };
    return [...t.querySelectorAll('tbody tr')].map((tr) => {
      const tds = [...tr.querySelectorAll('td')];
      return {
        name: text(tds[col('Candidate')]), state: text(tds[col('State')]), lozenge: tds[col('State')]?.querySelector('.pp-lozenge')?.className ?? '',
        href: tr.querySelector('a[href^="/hire/offers/"]')?.getAttribute('href') ?? null,
      };
    });
  });
}
/** Today's tones of the state lozenge (offer-words.ts on develop 9e1e243: rule 5 keeps them). */
const TONE: Record<State, string> = { DRAFT: '', WAITING_APPROVAL: 'warning', APPROVED: 'success', SENT: 'information', ACCEPTED: 'success', DECLINED: 'danger', EXPIRED: 'danger', WITHDRAWN: '' };
/** The server's order (newest first) of an approver-only person's list, or a Recruiter's. */
const serverOrder = (offers: OffersFake, co: Co, all: boolean) => offers.offers.filter((o) => o.company === co && (all || !!o.submitted_at)).sort(newestFirst);
/** What rule 2 counts for this person. */
const waitingFor = (offers: OffersFake, who: Who) => offers.offers.filter((o) => o.company === who.company && o.state === 'WAITING_APPROVAL' && (offers.draftedByMe.get(o.offer_id) ?? o.drafted_by === who.email) === false).sort(newestFirst);

/** A new offer of company A or B in the fake, Waiting for approval, drafted by `by`. */
function addWaiting(offers: OffersFake, n: number, co: Co, by: Who, name: string, created: string): Offer {
  const id = `offer-5e1d0c4a-0000-4000-9000-${String(n).padStart(12, '0')}`;
  const o: Offer = {
    offer_id: id, candidate_id: `CAND-01JDCQW${String(n).padStart(19, '0')}`, candidate_name: name, role_title: 'Fleet controller', department: 'Operations', company: co,
    state: 'WAITING_APPROVAL', version: 2, salary: 650000, currency: 'ZAR', start_date: '2026-12-01', expiry_date: '2026-11-26', created_at: created, drafted_by: by.email, drafted_by_name: by.full,
    submitted_at: created, approval_history: [], history: [{ from: null, to: 'DRAFT', by_kind: 'person', by_name: by.full, at: created }, { from: 'DRAFT', to: 'WAITING_APPROVAL', by_kind: 'person', by_name: by.full, at: created }],
  };
  offers.offers.push(o);
  return o;
}

/** Every heading and button in <main> is visible and not under the top bar (the parent's AC-12 check, for headings and buttons). */
async function headingsAndButtonsReachable(page: Page, where: string): Promise<void> {
  const problems = await page.evaluate(async () => {
    const out: string[] = [];
    const width = document.documentElement.clientWidth;
    const bar = document.querySelector('pp-top-navigation')?.getBoundingClientRect();
    const targets = [...document.querySelectorAll<HTMLElement>('main h1, main h2, main h3, main [role="heading"], main button, main a[ppButton], main a.pp-button')].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[inert],[hidden],[aria-hidden="true"]') && !el.closest('.pp-visually-hidden');
    });
    for (const el of targets) {
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const r = el.getBoundingClientRect();
      const label = `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)}"`;
      if (r.left < -1 || r.right > width + 1) out.push(`${label} is cut off sideways`);
      if (bar && r.top < bar.bottom - 1 && r.bottom > 0) out.push(`${label} is under the top bar`);
      const x = Math.min(Math.max(r.left + r.width / 2, 1), width - 1), y = Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1);
      const hit = document.elementFromPoint(x, y);
      if (hit && !el.contains(hit) && !hit.contains(el)) out.push(`${label} is covered by ${hit.tagName.toLowerCase()}.${String(hit.className).slice(0, 40)}`);
    }
    window.scrollTo(0, 0);
    return out;
  });
  expect(problems, where).toEqual([]);
}

// ================================================================ AC-4 The number
test.describe('AC-4 The number', () => {
  test.beforeEach(noBackendOnly);

  test('AC-4 The approver with the tick only sees 2 on the Offers entry in the employee shell after sign-in, and 2 in the HR shell after opening Offers; spoken "2 waiting"; one waiting read', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l }) => {
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l };
    const { page, offers, listed } = fx;
    const errors = watchErrors(page);
    expect(waitingFor(offers!, P.approver).map((o) => o.offer_id), 'the seed: two offers wait for Sipho (neither drafted by him), one is approved').toEqual([O.bothDraft, O.waiting]);
    await as(fx, P.approver);
    await expect(page).toHaveURL('/start');
    await expect.poll(() => badge(page), { message: 'the employee shell: 2 on Offers' }).toEqual(shows(2));
    await readsReach(page, listed!, 1, 'after sign-in');
    expect(await entryWords(page), 'the entry still reads "Offers"').toBe(W.offers);
    await openListFromNav(page);
    await expect.poll(() => badge(page), { message: 'the HR shell: 2 on Offers' }).toEqual(shows(2));
    if (!phone()) await expect(page.getByRole('link', { name: 'Offers 2 waiting', exact: true }), 'the screen reader name of the entry').toBeVisible();
    expect(listed!.waitingReads().every((c) => c.email === P.approver.email), 'every waiting read is Sipho\'s own').toBe(true);
    expect(errors, 'no console error').toEqual([]);
  });

  test('AC-4 HR with the approver tick and no Recruitment tick sees 2 on the Offers entry in the HR shell', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l }) => {
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l };
    const { page, listed } = fx;
    await as(fx, P.approverHr);
    await expect(page).toHaveURL('/hr');
    await expect.poll(() => badge(page)).toEqual(shows(2));
    await readsReach(page, listed!, 1, 'after sign-in');
    await openNav(page);
    expect((await navLabels(page)).filter((x) => x === W.offers).length, 'one Offers entry').toBe(1);
  });
});

// ================================================================ AC-5 Your own drafts do not count
test.describe('AC-5 Your own drafts do not count', () => {
  test.beforeEach(noBackendOnly);

  test('AC-5 The person with both ticks: one waiting offer they drafted and one by someone else gives 1; their own is not among the first rows', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l }) => {
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l };
    const { page, offers, listed } = fx;
    expect([offers!.offer(O.bothDraft).drafted_by, offers!.offer(O.waiting).drafted_by], 'the seed: Thandeka drafted bothDraft, Thandi drafted waiting').toEqual([P.both.email, P.recruiter.email]);
    await as(fx, P.both);
    await expect.poll(() => badge(page)).toEqual(shows(1));
    await readsReach(page, listed!, 1, 'after sign-in');
    await openListFromNav(page);
    const got = await listRows(page);
    expect(got[0]?.name, 'the first row is the one offer waiting for them').toBe(NAMES.waiting);
    expect(got.findIndex((r) => r.name === NAMES.bothDraft), 'their own waiting offer is after the waiting-for-you rows').toBeGreaterThan(0);
    expect(got.map((r) => r.name).slice(1), 'then the rest in the server\'s order').toEqual(serverOrder(offers!, 'A', true).filter((o) => o.offer_id !== O.waiting).map((o) => o.candidate_name));
    await expect.poll(() => badge(page)).toEqual(shows(1));
  });

  test('AC-5 With only their own waiting offer: no number, and the list is in the server\'s order', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l }) => {
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l };
    const { page, offers, listed } = fx;
    const w = offers!.offer(O.waiting);
    w.state = 'APPROVED'; w.approval = { approver_name: P.approver.full, at: '2026-11-18T09:00:00.000Z', mode: 'ONE_APPROVER' };
    await as(fx, P.both);
    await readsReach(page, listed!, 1, 'after sign-in');
    expect(await badge(page), 'no number: the only waiting offer is their own').toBeNull();
    await openListFromNav(page);
    expect((await listRows(page)).map((r) => r.name), 'the server\'s order, unchanged').toEqual(serverOrder(offers!, 'A', true).map((o) => o.candidate_name));
    expect(await badge(page), 'still no number').toBeNull();
    expect(await entryWords(page)).toBe(W.offers);
  });

  test('AC-5 The number follows drafted_by_me alone: the same people, with the server saying Sipho drafted one, gives 1', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l }) => {
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l };
    const { page, offers, listed } = fx;
    offers!.draftedByMe.set(O.waiting, true);
    await as(fx, P.approver);
    await expect.poll(() => badge(page)).toEqual(shows(1));
    await readsReach(page, listed!, 1, 'after sign-in');
    await openListFromNav(page);
    expect((await listRows(page))[0]?.name, 'the one still waiting for him comes first').toBe(NAMES.bothDraft);
  });

  test('AC-5 A row with no drafted_by_me never counts: the list answer leaves it off, and the approver with two waiting gets no number', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l }) => {
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l };
    const { page, offers, listed } = fx;
    expect(waitingFor(offers!, P.approver).length, 'the seed: two offers wait for the approver').toBe(2);
    listed!.withoutFlag = true;
    await as(fx, P.approver);
    await readsReach(page, listed!, 1, 'after sign-in');
    expect(await badge(page), 'no number: no row says drafted_by_me false').toBeNull();
    expect(await entryWords(page)).toBe(W.offers);
    await openListFromNav(page);
    expect((await listRows(page)).map((r) => r.name), 'the server\'s order, unchanged').toEqual(serverOrder(offers!, 'A', false).map((o) => o.candidate_name));
    expect(await badge(page), 'still no number').toBeNull();
  });
});

// ================================================================ AC-6 No number when there is nothing, or no right
test.describe('AC-6 No number when there is nothing, or no right', () => {
  test.beforeEach(noBackendOnly);

  test('AC-6 Nothing waits: the read is made and no number shows', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l }) => {
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l };
    const { page, offers, listed } = fx;
    for (const o of offers!.offers) if (o.state === 'WAITING_APPROVAL') o.state = 'APPROVED';
    await as(fx, P.approver);
    await readsReach(page, listed!, 1, 'after sign-in');
    await openNav(page);
    expect(await navLabels(page), 'the Offers entry is there').toContain(W.offers);
    expect(await badge(page), 'no number').toBeNull();
    expect(await entryWords(page), 'no "0" and no other word on the entry').toBe(W.offers);
  });

  test('AC-6 A Recruiter without the tick: no number and no waiting read, also on the Offers list', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l }) => {
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l };
    const { page, offers, listed } = fx;
    await as(fx, P.recruiter);
    await quiet(page);
    await openListFromNav(page);
    expect(listed!.listLoads().length, 'the list loaded (so the screen did ask the list)').toBeGreaterThanOrEqual(1);
    expect(await badge(page), 'no number').toBeNull();
    expect(listed!.waitingCalls().map((c) => c.query), 'no state=WAITING_APPROVAL request').toEqual([]);
    expect((await listRows(page)).map((r) => r.name), 'the server\'s order, unchanged').toEqual(serverOrder(offers!, 'A', true).map((o) => o.candidate_name));
  });

  test('AC-6 The tick with the Recruitment module off: no Offers entry, no number, no offers request at all', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l }) => {
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l };
    const { page, modules, offers, listed } = fx;
    modules!.answers.A = ['onboarding'];
    for (const who of [P.approver, P.approverHr]) {
      await signInAs(fx.signIn, fx.cognito, modules, fx.hire, who);
      await expect(page).toHaveURL(who.lands!);
      await quiet(page);
      await openNav(page);
      expect(await navLabels(page), `${who.full}: no Offers entry`).not.toContain(W.offers);
      await signOutQuietly(page);
    }
    expect(listed!.calls.map((c) => c.query), 'no list or waiting read').toEqual([]);
    expect(offers!.requests.map((c) => `${c.method} ${c.path}`), 'no offers request').toEqual([]);
  });

  for (const mode of ['forbidden', 'offline', 'wrong-shape'] as const) {
    test(`AC-6 With the modules call failing (${mode}): the approver gets no number and makes no waiting read (rec-ui-04 AC-1 stays true)`, async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l }) => {
      const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l };
      const { page, modules, offers, listed } = fx;
      modules!.mode = mode;
      await signInAs(fx.signIn, fx.cognito, modules, fx.hire, P.approver);
      await expect(page).toHaveURL(P.approver.lands!);
      await quiet(page);
      expect(await badge(page)).toBeNull();
      expect(listed!.calls.map((c) => c.query), 'no list or waiting read').toEqual([]);
      expect(offers!.requests, 'no offers request').toEqual([]);
    });
  }

  for (const [what, refusal] of [['500', { waiting: true, status: 500 }], ['403', { waiting: true, status: 403 }], ['dropped', { waiting: true, abort: true }]] as const) {
    test(`AC-6 A failed waiting read (${what}): no number, no message, no retry; the sidebar and the Offers page still work`, async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l }) => {
      const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l };
      const { page, listed } = fx;
      const errors = watchErrors(page);
      listed!.refuseOnce(refusal);
      await as(fx, P.approver);
      await readsReach(page, listed!, 1, 'after sign-in');
      await page.waitForTimeout(1500);
      expect(listed!.waitingReads().length, 'no retry by itself (D-T-5.3.6)').toBe(1);
      expect(await badge(page), 'no number').toBeNull();
      expect(await entryWords(page), 'the entry reads "Offers" only').toBe(W.offers);
      await expect(page.locator('.pp-flag, [role="alert"], pp-flag'), 'no message anywhere').toHaveCount(0);
      await expect(page.locator('pp-side-navigation .pp-section-message, main .pp-section-message'), 'no section message').toHaveCount(0);
      await openNav(page);
      expect(await navLabels(page), 'the sidebar is as it was').toEqual(expect.arrayContaining(['Today', W.offers]));
      await clickNav(page, W.offers);
      await expect(h1(page)).toHaveText(W.offers);
      await expect(table(page), 'the Offers page works').toBeVisible();
      await expect.poll(() => badge(page), { message: 'the next read (opening Offers) shows the number' }).toEqual(shows(2));
      expect(errors, 'no console error').toEqual([]);
    });
  }

  test('AC-6 Company B\'s approver with B\'s Recruitment off (the locked fake\'s default): no Offers entry and no waiting read', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l }) => {
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l };
    const { page, offers, listed } = fx;
    await as(fx, P.approverB);
    await quiet(page);
    await openNav(page);
    expect(await navLabels(page)).not.toContain(W.offers);
    expect(await badge(page)).toBeNull();
    expect(listed!.calls.map((c) => c.query), 'no list or waiting read').toEqual([]);
    expect(offers!.requests, 'no offers request').toEqual([]);
  });
});

// ================================================================ AC-7 Waiting for you first
test.describe('AC-7 Waiting for you first', () => {
  test.beforeEach(noBackendOnly);

  test('AC-7 The approver\'s list: the offers waiting for him first (newest first), then the rest in the server\'s order, each once; words and tones as today', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l }) => {
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l };
    const { page, offers } = fx;
    // One more waiting offer, older than every other (so the server puts it last): it must still come first, in its place.
    addWaiting(offers!, 1, 'A', P.recruiter2, 'Zinhle Oldest', '2026-10-20T08:00:00.000Z');
    await as(fx, P.approver);
    await expect.poll(() => badge(page)).toEqual(shows(3));
    await openListFromNav(page);
    const got = await listRows(page);
    const first = waitingFor(offers!, P.approver);
    const rest = serverOrder(offers!, 'A', false).filter((o) => !first.includes(o));
    expect(first.map((o) => o.candidate_name), 'the set: three waiting, newest first').toEqual([NAMES.bothDraft, NAMES.waiting, 'Zinhle Oldest']);
    expect(got.map((r) => r.name), 'waiting for him first, then the rest in the server\'s order').toEqual([...first, ...rest].map((o) => o.candidate_name));
    expect(new Set(got.map((r) => r.href)).size, 'each offer once').toBe(got.length);
    for (const [r, o] of got.map((r, i) => [r, [...first, ...rest][i]!] as const)) {
      expect(r.state, `${o.candidate_name}: the state word`).toBe(W.states[o.state]);
      expect(r.lozenge.split(/\s+/).sort(), `${o.candidate_name}: the lozenge as today`).toEqual(['pp-lozenge', ...(TONE[o.state] ? [`pp-lozenge--${TONE[o.state]}`] : [])].sort());
    }
    // Nothing else on the page changes: the title, the line and the five columns.
    await expect(main(page).getByText(W.line, { exact: true })).toBeVisible();
    const heads = (await table(page).locator('thead th').allTextContents()).map(norm).filter((x) => x && x !== 'Open');
    expect(heads).toEqual([...W.columns]);
    await expect(main(page).getByText(/waiting for you/i), 'no new words over the rows').toHaveCount(0);
  });

  test('AC-7 A Recruiter without the tick sees the server\'s order unchanged', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l }) => {
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l };
    const { page, offers } = fx;
    addWaiting(offers!, 1, 'A', P.recruiter2, 'Zinhle Oldest', '2026-10-20T08:00:00.000Z');
    await as(fx, P.recruiter);
    await openListFromNav(page);
    expect((await listRows(page)).map((r) => r.name)).toEqual(serverOrder(offers!, 'A', true).map((o) => o.candidate_name));
  });
});

// ================================================================ AC-8 The number follows
test.describe('AC-8 The number follows', () => {
  test.beforeEach(noBackendOnly);

  test('AC-8 Approve one of two: 1 without a reload; send back the other: no number; the Offers list reads again; moving between other pages reads nothing', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l }) => {
    test.setTimeout(120_000);
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l };
    const { page, offers, listed } = fx;
    const loads: string[] = [];
    page.on('framenavigated', (f) => { if (f === page.mainFrame()) loads.push(f.url()); });
    await as(fx, P.approver);
    await expect.poll(() => badge(page)).toEqual(shows(2));
    await readsReach(page, listed!, 1, 'after sign-in');
    let documents = await page.evaluate(() => performance.getEntriesByType('navigation').length + ':' + performance.timeOrigin);

    // Other pages, in the app: no new read.
    await clickNav(page, 'My onboarding');
    await expect(page).toHaveURL('/start/onboarding');
    await quiet(page);
    await clickNav(page, 'Today');
    await expect(page).toHaveURL('/start');
    await quiet(page);
    expect(listed!.waitingReads().length, 'Today and My onboarding: no new waiting read').toBe(1);

    // Opening Offers reads again (once); opening one offer does not.
    await openListFromNav(page);
    await readsReach(page, listed!, 2, 'opening Offers');
    await table(page).locator('tbody tr').filter({ hasText: NAMES.waiting }).getByRole('link', { name: NAMES.waiting, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/hire/offers/${O.waiting}$`));
    await expect(stateCard(page)).toBeVisible();
    await quiet(page);
    expect(listed!.waitingReads().length, 'opening one offer: no new waiting read').toBe(2);
    expect(await page.evaluate(() => performance.getEntriesByType('navigation').length + ':' + performance.timeOrigin), 'all of this without loading the app again').toBe(documents);

    // Approve: the number shows 1, no reload.
    await btn(stateCard(page), W.approve).click();
    await expect.poll(() => offers!.offer(O.waiting).state).toBe('APPROVED');
    await expect.poll(() => badge(page), { message: 'after Approve: 1, without a reload' }).toEqual(shows(1));
    await readsReach(page, listed!, 3, 'after Approve');
    documents = await page.evaluate(() => performance.getEntriesByType('navigation').length + ':' + performance.timeOrigin);

    // The other one, from the list: Send back. Then no number.
    await openListFromNav(page);
    await readsReach(page, listed!, 4, 'opening Offers again');
    await table(page).locator('tbody tr').filter({ hasText: NAMES.bothDraft }).getByRole('link', { name: NAMES.bothDraft, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/hire/offers/${O.bothDraft}$`));
    await stateCard(page).getByLabel(W.sendBackPrompt, { exact: true }).fill(NOTE);
    await btn(stateCard(page), W.sendBack).click();
    await expect.poll(() => offers!.offer(O.bothDraft).state).toBe('DRAFT');
    await readsReach(page, listed!, 5, 'after Send back');
    await expect.poll(() => badge(page), { message: 'after Send back: no number' }).toBeNull();
    expect(await page.evaluate(() => performance.getEntriesByType('navigation').length + ':' + performance.timeOrigin), 'without a reload').toBe(documents);
    expect(await entryWords(page)).toBe(W.offers);
    void loads;
  });

  test('AC-8 A refused Approve (the server\'s 403) changes nothing: the number stays 2', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l }) => {
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l };
    const { page, offers, listed } = fx;
    await as(fx, P.approver);
    await expect.poll(() => badge(page)).toEqual(shows(2));
    await openListFromNav(page);
    await table(page).locator('tbody tr').filter({ hasText: NAMES.waiting }).getByRole('link', { name: NAMES.waiting, exact: true }).click();
    await expect(stateCard(page)).toBeVisible();
    offers!.refuse({ method: 'POST', path: /\/approve$/, status: 403, body: { error: 'Forbidden' } });
    await btn(stateCard(page), W.approve).click();
    await quiet(page);
    expect(offers!.offer(O.waiting).state, 'still waiting').toBe('WAITING_APPROVAL');
    expect(await badge(page), 'the number stays').toEqual(shows(2));
    void listed;
  });
});

// ================================================================ AC-9 Company B
test.describe('AC-9 Company B', () => {
  test.beforeEach(noBackendOnly);

  test('AC-9 With B\'s Recruitment on (this test only): B\'s approver sees 1, B\'s offer first, and nothing of A; A\'s approver sees A\'s 3 and never B\'s offer', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l }) => {
    test.setTimeout(120_000);
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l };
    const { page, offers, modules, listed } = fx;
    modules!.answers.B = ['onboarding', 'recruitment'];
    const bOffer = addWaiting(offers!, 21, 'B', P.recruiterB, 'Hlengiwe Bwaiting', '2026-11-15T08:00:00.000Z');
    addWaiting(offers!, 2, 'A', P.recruiter2, 'Amahle Third', '2026-11-14T08:00:00.000Z');
    const aNames = offers!.offers.filter((o) => o.company === 'A').map((o) => o.candidate_name);
    expect(waitingFor(offers!, P.approver).length, 'A has three waiting for its approver').toBe(3);
    expect(waitingFor(offers!, P.approverB).map((o) => o.offer_id), 'B has one waiting for its approver').toEqual([bOffer.offer_id]);

    await as(fx, P.approverB);
    await expect.poll(() => badge(page), { message: 'B\'s approver: 1' }).toEqual(shows(1));
    await readsReach(page, listed!, 1, 'B after sign-in');
    await openListFromNav(page);
    const got = await listRows(page);
    expect(got[0]?.name, 'the first row is B\'s waiting offer').toBe(bOffer.candidate_name);
    const text = norm(await page.locator('body').innerText());
    expect(aNames.filter((n) => text.includes(n)), 'no A name on the page or in the sidebar').toEqual([]);
    expect(await badge(page)).toEqual(shows(1));
    expect(listed!.calls.filter((c) => c.email === P.approverB.email).every((c) => c.company === 'B'), 'B\'s reads are B\'s caller\'s').toBe(true);

    await signOutQuietly(page);
    await as(fx, P.approver);
    await expect.poll(() => badge(page), { message: 'A\'s approver: 3' }).toEqual(shows(3));
    await openListFromNav(page);
    expect((await listRows(page)).map((r) => r.name), 'A\'s approver never sees B\'s offer').not.toContain(bOffer.candidate_name);
    expect(norm(await page.locator('body').innerText())).not.toContain(bOffer.candidate_name);
  });
});

// ================================================================ AC-10 Phone
test.describe('AC-10 Phone', () => {
  test.beforeEach(noBackendOnly);
  test.beforeEach(() => test.skip(!phone(), 'Phone only: the criterion is the 390 wide screen.'));

  test('AC-10 At 390 with the drawer open the number sits next to "Offers", fully visible and not under the top bar; on the Offers list every heading and button is reachable', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l }) => {
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l };
    const { page } = fx;
    for (const where of ['the employee shell', 'the HR shell']) {
      if (where === 'the HR shell') await openListFromNav(page);
      else await as(fx, P.approver);
      await expect.poll(() => badge(page)).toEqual(shows(2));
      await openNav(page);
      const count = offersEntry(page).locator('.pp-side-navigation__count');
      await expect(count, `${where}: the number is visible`).toBeVisible();
      await count.scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      const [c, l, bar] = [await count.boundingBox(), await offersEntry(page).locator('.pp-side-navigation__label').boundingBox(), await page.locator('pp-top-navigation').boundingBox()];
      const vp = page.viewportSize()!;
      expect(c && l && bar, `${where}: boxes`).toBeTruthy();
      expect([c!.x >= 0, c!.x + c!.width <= vp.width + 1, c!.y >= 0, c!.y + c!.height <= vp.height + 1], `${where}: the number is fully on the screen`).toEqual([true, true, true, true]);
      expect(c!.x >= l!.x + l!.width - 1, `${where}: the number is after the label`).toBe(true);
      expect(c!.y < l!.y + l!.height && c!.y + c!.height > l!.y, `${where}: on the label's line`).toBe(true);
      const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.pp-side-navigation__count') !== null, { x: c!.x + c!.width / 2, y: c!.y + c!.height / 2 });
      expect(hit, `${where}: nothing covers the number (the top bar included)`).toBe(true);
      await closeNav(page);
    }
    // The drawer slides away: wait until it no longer covers the page heading.
    await expect.poll(() => page.evaluate(() => { const h = document.querySelector('main h1')!.getBoundingClientRect(); return !!document.elementFromPoint(h.left + h.width / 2, h.top + h.height / 2)?.closest('main'); }), { message: 'the drawer is shut' }).toBe(true);
    await headingsAndButtonsReachable(page, 'the Offers list at 390');
  });
});

// ================================================================ AC-11 More than one page
test.describe('AC-11 More than one page', () => {
  test.beforeEach(noBackendOnly);

  test('AC-11 With 101 offers of A waiting for the approver the number is 101 (the read follows nextToken), and the list shows all 101 first', async ({ page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l }) => {
    test.setTimeout(120_000);
    const fx: Fx = { page: _p, signIn: _s, cognito: _c, modules: _m, hire: _h, offers: _o, listed: _l };
    const { page, offers, listed } = fx;
    for (let i = 0; i < 99; i++) addWaiting(offers!, 100 + i, 'A', i % 2 ? P.recruiter : P.recruiter2, `Wait Person ${String(i + 1).padStart(3, '0')}`, new Date(Date.UTC(2026, 10, 14, 8, i)).toISOString());
    const first = waitingFor(offers!, P.approver);
    expect(first.length, '101 waiting for Sipho').toBe(101);
    await as(fx, P.approver);
    await expect.poll(() => badge(page), { message: 'the number is 101' }).toEqual(shows(101));
    expect(listed!.waitingCalls().length, 'two pages read for the one waiting read').toBe(2);
    expect(listed!.waitingCalls()[1]?.query['nextToken'], 'the second page asks with the nextToken the first gave').toBeTruthy();
    await openListFromNav(page);
    const got = await listRows(page);
    expect(got.slice(0, 101).map((r) => r.href), 'all 101 first, newest first').toEqual(first.map((o) => `/hire/offers/${o.offer_id}`));
    expect(new Set(got.map((r) => r.href)).size, 'each offer once').toBe(got.length);
  });
});

// ================================================================ AC-12 pepla-dev (judged after merge)
test.describe('AC-12 pepla-dev', () => {
  test.skip(!ON_DEV, 'AC-12 runs on pepla-dev only.');
  const env = (k: string) => process.env[k] ?? '';
  const DEV_SITE = 'https://df2hrxausiknc.cloudfront.net';
  const JWT_IN = /eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*/;

  test('AC-12 @pepla-dev The dev approver of A sees the number of offers waiting for them, equal to the API\'s answer, and the first row is one of them; the walk company\'s login sees none of A\'s offers and its own number', async ({ page, signIn }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-1280', 'pepla-dev: once, at 1280.');
    test.setTimeout(5 * 60_000);
    const approver = { email: env('E2E_APPROVER_EMAIL'), password: env('E2E_APPROVER_PASSWORD') };
    const other = { email: env('E2E_TF_B_EMAIL'), password: env('E2E_TF_B_PASSWORD') };
    expect(approver.email && approver.password, 'the approver test login is set (E2E_APPROVER, load-e2e-logins.py)').toBeTruthy();
    expect(other.email && other.password, 'the walk company\'s login is set (E2E_TF_B, load-e2e-logins.py)').toBeTruthy();
    const envFile = readFileSync(join(__dirname, '..', '..', 'src', 'environments', 'environment.ts'), 'utf8');
    const api = (/talentFlowApiUrl\s*:\s*['"`]([^'"`]+)['"`]/.exec(envFile)?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
    expect(api, 'pepla-web\'s talentFlowApiUrl is the dev TalentFlow API').toMatch(/^https:\/\/[^/]+\.execute-api\./);

    // Real preflights for the waiting read, from the dev site and from the address under test.
    const under = new URL(String(testInfo.project.use.baseURL ?? process.env['E2E_BASE_URL'] ?? 'http://127.0.0.1:4300')).origin;
    for (const origin of [...new Set([DEV_SITE, under])]) {
      const pre = await page.request.fetch(`${api}/v1/offers?state=WAITING_APPROVAL`, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' } });
      expect(pre.status(), `${origin}: the preflight passes`).toBeLessThan(300);
      expect([origin, '*'], `${origin}: the origin is allowed`).toContain(pre.headers()['access-control-allow-origin'] ?? '');
    }

    let token = '';
    page.on('request', (r) => { const a = r.headers()['authorization'] ?? ''; if (r.url().startsWith(api) && JWT_IN.test(a)) token = a; });
    /** Every row of the waiting read, page after page, with this token. */
    const waitingRows = async (): Promise<Array<Record<string, unknown>>> => {
      const out: Array<Record<string, unknown>> = [];
      let next: string | undefined;
      for (let n = 0; n < 20; n++) {
        const r = await page.request.get(`${api}/v1/offers?state=WAITING_APPROVAL${next ? `&nextToken=${encodeURIComponent(next)}` : ''}`, { headers: { Authorization: token } });
        expect(r.status(), 'the waiting read answers 200').toBe(200);
        const b = (await r.json()) as { offers?: Array<Record<string, unknown>>; nextToken?: string };
        out.push(...(b.offers ?? []));
        next = b.nextToken;
        if (!next) break;
      }
      return out;
    };
    const forYou = (rows: Array<Record<string, unknown>>) => rows.filter((x) => x['state'] === 'WAITING_APPROVAL' && x['drafted_by_me'] === false);
    const reach = async () => {
      await expect.poll(() => token !== '', { message: 'the app called the API with the sign-in', timeout: 30_000 }).toBe(true);
      await quiet(page);
      if (!(await page.locator('pp-top-navigation').isVisible())) await page.goto('/hire/offers');
      await quiet(page);
    };

    // Company A's approver.
    await signIn.open();
    await signIn.signInAs(approver);
    await reach();
    let rowsA = await waitingRows();
    let mineA = forYou(rowsA);
    testInfo.annotations.push({ type: 'A waiting for the approver', description: String(mineA.length) });
    expect(mineA.length, 'the seed\'s waiting offers: at least 1 waits for the approver').toBeGreaterThanOrEqual(1);
    expect(rowsA.every((x) => typeof x['drafted_by_me'] === 'boolean'), 'every row carries drafted_by_me').toBe(true);
    // Child lock rec-05.7: other dev tests make offers wait for this approver and approve them in the same minute (REC-UI-04.2 AC-14.1 and REC-05
    // AC-11 draft, submit and approve one), so a number read from the API once can be out of date by the time the number on the screen is read
    // (nightly run 47124384371, 3 Dec 2026: the API said 3, the number said 2 a moment later). Each try reads the API's rows and the number
    // together; the test passes when they agree at the same moment, and fails after 30 seconds with the last pair it saw. mineA and rowsA are
    // the API's rows at that moment.
    await expect.poll(async () => {
      rowsA = await waitingRows();
      mineA = forYou(rowsA);
      const shown = await badge(page);
      const api = shows(mineA.length);
      return JSON.stringify(shown) === JSON.stringify(api) ? 'the same' : `the number shows ${JSON.stringify(shown)}, the API's waiting-for-you rows give ${JSON.stringify(api)}`;
    }, { message: 'the number equals the API\'s waiting-for-you rows', timeout: 30_000 }).toBe('the same');
    await openListFromNav(page);
    const firstHref = await table(page).locator('tbody tr').first().locator('a[href^="/hire/offers/"]').first().getAttribute('href');
    // The list is read a moment after the number, so the first row may be one that came in since: it is one of the rows of either read.
    const laterA = forYou(await waitingRows());
    expect([...mineA, ...laterA].map((x) => `/hire/offers/${x['offer_id']}`), 'the first row is one of them').toContain(firstHref);
    const aIds = new Set(rowsA.map((x) => String(x['offer_id'])));
    const allA = await page.request.get(`${api}/v1/offers`, { headers: { Authorization: token } });
    for (const x of (((await allA.json()) as { offers?: Array<Record<string, unknown>> }).offers ?? [])) aIds.add(String(x['offer_id']));

    // Another company's login (the walk company, Recruitment on; Admin with the tick, not a Recruiter).
    await forgetSignIn(page);
    token = '';
    await signIn.open();
    await signIn.signInAs(other);
    await reach();
    const rowsB = await waitingRows();
    const allB = await page.request.get(`${api}/v1/offers`, { headers: { Authorization: token } });
    expect(allB.status(), 'its list answers 200').toBe(200);
    const idsB = [...rowsB, ...(((await allB.json()) as { offers?: Array<Record<string, unknown>> }).offers ?? [])].map((x) => String(x['offer_id']));
    expect(idsB.filter((x) => aIds.has(x)), 'none of A\'s offer ids in its answers').toEqual([]);
    const mineB = forYou(rowsB);
    testInfo.annotations.push({ type: 'walk company waiting for tf-b', description: String(mineB.length) });
    await quiet(page);
    if (mineB.length === 0) expect(await badge(page), 'nothing waits for it: no number').toBeNull();
    else await expect.poll(() => badge(page), { timeout: 30_000 }).toEqual(shows(mineB.length));
  });
});
