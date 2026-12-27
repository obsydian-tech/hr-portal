import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page, Response } from '@playwright/test';
import { avatarButton, type SignInPage } from '../fixtures';
import { forgetSignIn } from '../sign-in-again';
import { API_ONLY, BACK, NOT_FOUND, SEP, type Answer, type Call, type Frame, type Key, type Listed, type PersonView, type Picture, type Reach, type Who } from './judge';
import type { Io } from './walk';

/**
 * NH-398 · the walk's io on pepla-dev (AC-9): real sign-in through the sign-in page, the real routes with each login's own ID token,
 * and the screen readers. The readers (readFrame, reachOf, personView, peopleNames, addressesShown) are also run in the no-backend run
 * against the app with stand-ins (the "Control" tests), so a wrong selector shows before merge.
 * Never printed or kept: a password, a sign-in address, a token, the upload link's address or any X-Amz- value.
 */

/** E2E_<X>_EMAIL / E2E_<X>_PASSWORD, loaded by scripts/ci/load-e2e-logins.py. In the main run E2E_HR_B is hr-b, company B (spec fact 7). */
export const LOGIN_ENV: Record<Who, string> = { hr: 'E2E_HR', tf: 'E2E_TF', hrB: 'E2E_HR_B', adminB: 'E2E_ADMIN_B', managerB: 'E2E_MANAGER_B', paused: 'E2E_HR_PAUSED' };
export type Login = { email: string; password: string };
export const devLogins = (): Record<Who, Login> =>
  Object.fromEntries(Object.entries(LOGIN_ENV).map(([k, p]) => [k, { email: process.env[`${p}_EMAIL`] ?? '', password: process.env[`${p}_PASSWORD`] ?? '' }])) as Record<Who, Login>;

/** Where the pictures go (AC-11): outside Playwright's output folder, which each later Playwright step of the dev job empties, in a folder
 *  git ignores (pepla-web/.gitignore "/tmp") and not hidden (the upload step leaves hidden folders out unless told otherwise). */
export const PICTURES_DIR = join(__dirname, '..', '..', '..', '..', 'tmp', 'nh-398-pictures');

/** The API addresses the app is built with (pepla-web/src/environments/environment.ts, written by CI for pepla-dev). */
export function apiBases(): Record<Exclude<Call['api'], 'storage'>, string> {
  const file = join(__dirname, '..', '..', '..', '..', 'src', 'environments', 'environment.ts');
  const src = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const pick = (n: string) => (new RegExp(`${n}\\s*:\\s*['"\`]([^'"\`]+)['"\`]`).exec(src)?.[1] ?? '').replace(/\/+$/, '');
  return { employees: pick('employeesApiUrl'), talentFlow: pick('talentFlowApiUrl').replace(/\/v1$/, ''), agent: pick('agentApiUrl') };
}

const claims = (jwt: string): Record<string, unknown> => { try { return JSON.parse(Buffer.from(jwt.split('.')[1] ?? '', 'base64url').toString('utf8')); } catch { return {}; } };
const isCompanyRead = (r: Response) => r.request().method() === 'GET' && /\/v1\/company$/.test(new URL(r.url()).pathname);

/** The frame: tab title, the top bar and side menu text (with labels, titles and image alts), the logo images, the bar colour. */
export async function readFrame(page: Page): Promise<Frame> {
  return page.evaluate(() => {
    // Only what is on screen counts (standing line 4): a hidden part, label or image does not show the company.
    const onScreen = (e: Element) => e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().width > 0;
    const parts = [...document.querySelectorAll('[role="banner"], [role="navigation"][aria-label="Main"]')].filter(onScreen);
    const text = parts.map((p) => [(p as HTMLElement).innerText, ...[...p.querySelectorAll('[aria-label], [title], img[alt]')].filter(onScreen).map((e) => `${e.getAttribute('aria-label') ?? ''} ${e.getAttribute('title') ?? ''} ${e.getAttribute('alt') ?? ''}`)].join(' ')).join(' ').replace(/\s+/g, ' ');
    const logos = [...new Set(parts.flatMap((p) => [...p.querySelectorAll('img')].filter(onScreen).map((i) => i.getAttribute('src') ?? '')).filter(Boolean))];
    const bar = document.querySelector('[role="banner"]');
    const rgb = bar ? getComputedStyle(bar).backgroundColor : '';
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(rgb);
    const hex = m && (m[4] === undefined || Number(m[4]) > 0) ? [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('').toUpperCase() : null;
    const root = document.documentElement;
    const dark = root.getAttribute('data-theme') === 'dark' || (root.getAttribute('data-theme') !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
    return { title: document.title, text, logos, bar: hex, styled: !!document.getElementById('company-colour-style') && root.hasAttribute('data-company-frame'), scheme: dark ? 'dark' as const : 'light' as const };
  });
}

/** AC-10: visible, not cut off at the side, not under the top bar, nothing covering its middle (standing line 4). */
export async function reachOf(page: Page, el: Locator, what: string): Promise<Reach> {
  const out: Reach = { what, visible: false, inside: false, underBar: false, covered: true };
  if ((await el.count()) === 0) return out;
  const one = el.first();
  await one.scrollIntoViewIfNeeded().catch(() => undefined);
  out.visible = await one.isVisible();
  const box = await one.boundingBox();
  if (!out.visible || !box) return out;
  const width = page.viewportSize()?.width ?? 1280;
  out.inside = box.x >= -1 && box.x + box.width <= width + 1;
  const bar = await page.locator('[role="banner"]').first().boundingBox().catch(() => null);
  if (bar && !(await one.evaluate((n) => !!n.closest('[role="banner"]')))) out.underBar = box.y < bar.y + bar.height - 1 && box.y + box.height > bar.y + 1;
  out.covered = !(await one.evaluate((n) => { const r = n.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 12)); return !!t && (t === n || n.contains(t) || t.contains(n)); }));
  return out;
}

/** The named phone items on the page now open (judge.ts PHONE_ITEMS). */
export function phoneItem(page: Page, prefix: string, item: string, companyName: string): Locator {
  const banner = page.getByRole('banner');
  if (item === 'company name') return banner.getByRole('link', { name: `${companyName} home`, exact: true });
  if (item === 'logo') return banner.locator('img');
  if (item === BACK) return page.getByRole('link', { name: BACK, exact: true });
  return prefix.endsWith('not found') ? page.getByRole('heading', { name: NOT_FOUND, exact: true }) : page.locator('main h1');
}

/** One person's address, as the page shows it: the not-found heading (or the first heading), the Back link, the page text. */
export async function personView(page: Page): Promise<PersonView> {
  const notFound = page.getByRole('heading', { name: NOT_FOUND, exact: true });
  const anyHeading = page.locator('main h1, main h2').first();
  await notFound.or(anyHeading).first().waitFor({ state: 'visible', timeout: 30_000 }).catch(() => undefined);
  // Wait while the record is still loading (its skeleton), so the first heading read is the page's answer.
  await page.locator('pp-skeleton-group').first().waitFor({ state: 'detached', timeout: 15_000 }).catch(() => undefined);
  const heading = (await notFound.count()) ? NOT_FOUND : (await anyHeading.count()) ? (await anyHeading.innerText()).trim() : null;
  const back = await page.getByRole('link', { name: BACK, exact: true }).isVisible().catch(() => false);
  const text = await page.locator('main').innerText().catch(() => '');
  return { heading, back, text };
}

/** The names the People page shows (page 1, as a person first sees it). */
export async function peopleNames(page: Page): Promise<string[]> {
  const rows = page.locator('main table tbody tr');
  await rows.first().or(page.locator('main .pp-empty-state')).first().waitFor({ state: 'visible', timeout: 30_000 }).catch(() => undefined);
  return (await page.locator('main table tbody tr a[href*="/hr/people/"]').allInnerTexts()).map((s) => s.trim()).filter(Boolean);
}

/** Which of the given logins' addresses show on screen outside the masked parts (keys only, never an address). */
export async function addressesShown(page: Page, emails: Record<string, string>, masks: Locator[]): Promise<string[]> {
  await page.evaluate(() => document.querySelectorAll('[data-nh398-mask]').forEach((e) => e.removeAttribute('data-nh398-mask')));
  for (const m of masks) for (const el of await m.elementHandles()) await el.evaluate((e) => (e as HTMLElement).setAttribute('data-nh398-mask', ''));
  const shown = await page.evaluate((list) => {
    const out = new Set<string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const attrs = [...document.querySelectorAll('[value], [title], [aria-label], [placeholder]')];
    const visible = (el: Element | null) => { if (!el) return false; const r = (el as HTMLElement).getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || el.closest('[data-nh398-mask]') || !visible(el)) continue;
      for (const [k, e] of list) if (e && (n.textContent ?? '').toLowerCase().includes(e)) out.add(k);
    }
    for (const el of attrs) {
      if (el.closest('[data-nh398-mask]') || !visible(el)) continue;
      const v = `${(el as HTMLInputElement).value ?? ''} ${el.getAttribute('title') ?? ''} ${el.getAttribute('aria-label') ?? ''}`.toLowerCase();
      for (const [k, e] of list) if (e && v.includes(e)) out.add(k);
    }
    return [...out];
  }, Object.entries(emails).map(([k, e]) => [k, e.toLowerCase()] as [string, string]));
  return shown.sort();
}

/** The masked parts of every picture: the account menu, and any open menu or dialog. */
export const masksOf = (page: Page): Locator[] => [avatarButton(page), page.locator('[role="menu"]'), page.locator('[role="dialog"]')];

export class DevIo implements Io {
  readonly calls: Call[] = [];
  private readonly tokens: Partial<Record<Who, string>> = {};
  private readonly names: Partial<Record<Who, string>> = {};
  private current: Who | null = null;
  private readonly bases = apiBases();
  constructor(readonly page: Page, readonly signIn: SignInPage, readonly width: 'desktop' | 'phone', private readonly logins: Record<Who, Login>) {}

  /** `pageRead` false: the app never reads "my company" for this login (manager-b, below), so it is not waited for. */
  private async signInUi(who: Who, pageRead = true): Promise<Answer> {
    const page = this.page;
    let token = '';
    const listen = async (r: Response) => {
      if (!/cognito-idp\.[a-z0-9-]+\.amazonaws\.com/.test(r.url()) || r.request().method() !== 'POST') return;
      try { const b = (await r.json()) as { AuthenticationResult?: { IdToken?: string } }; if (b.AuthenticationResult?.IdToken) token = b.AuthenticationResult.IdToken; } catch { /* not JSON */ }
    };
    page.on('response', listen);
    await forgetSignIn(page);
    await this.signIn.open();
    const read = pageRead ? page.waitForResponse(isCompanyRead, { timeout: 45_000 }).catch(() => null) : Promise.resolve(null);
    await this.signIn.signInAs(this.logins[who]);
    const r = await read;
    for (let n = 0; n < 60 && !token; n++) await page.waitForTimeout(500);
    page.off('response', listen);
    this.tokens[who] = token;
    this.current = who;
    const body = r ? await r.json().catch(() => null) : null;
    this.names[who] = typeof body?.name === 'string' ? body.name : '';
    return { status: r?.status() ?? 0, body };
  }

  async enter(who: Who) {
    if (API_ONLY.includes(who as Key)) return this.enterApiOnly(who as Key);
    const answer = await this.signInUi(who);
    const page = this.page;
    let frame: Frame | null = null;
    if (who !== 'paused') {
      await page.locator('main h1, main h2').first().waitFor({ state: 'visible', timeout: 30_000 }).catch(() => undefined);
      // Let the frame settle: the name in the tab title, the logo image and the colour (each as "my company" answered; at most 20 s).
      for (let n = 0; n < 40; n++) {
        frame = await readFrame(page);
        const named = frame.title.includes(SEP);
        const logo = !answer.body?.logo || frame.logos.length > 0;
        const colour = !answer.body?.colour || frame.styled;
        if (named && logo && colour) break;
        await page.waitForTimeout(500);
      }
    }
    return { tenant: String(claims(this.tokens[who] ?? '')['tenant_id'] ?? ''), answer, frame };
  }

  /**
   * Child lock nh-398.1: manager-b has only the manager group and company B has no Recruitment, so the app signs it out (noAccess,
   * NH-301) and never reads "my company". It is signed in through the sign-in page for its own ID token, then "my company" is read
   * through the API with that token. No frame is read. Where the app went is noted for a person to see; it is not judged.
   */
  private async enterApiOnly(who: Key) {
    await this.signInUi(who, false);
    await this.page.waitForURL(/\/sign-in(\?|$)/, { timeout: 10_000 }).catch(() => undefined);
    this.log(`${who}: signed in through the sign-in page; the app shows ${new URL(this.page.url()).pathname}; "my company" read through the API only`);
    const answer = await this.send(who, 'employees', 'GET', '/v1/company');
    this.names[who] = typeof answer.body?.name === 'string' ? answer.body.name : '';
    return { tenant: String(claims(this.tokens[who] ?? '')['tenant_id'] ?? ''), answer, frame: null };
  }

  async send(who: Who, api: Exclude<Call['api'], 'storage'>, method: string, path: string, body?: Record<string, unknown>): Promise<Answer> {
    this.calls.push({ who, method, api, path, bodyKeys: Object.keys(body ?? {}).sort() });
    const r = await this.page.request.fetch(`${this.bases[api]}${path}`, {
      method, headers: { Authorization: `Bearer ${this.tokens[who] ?? ''}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { data: body } : {}),
      failOnStatusCode: false,
    }).catch(() => null);
    if (!r) return { status: 0, body: null };
    const text = await r.text().catch(() => '');
    let parsed: unknown = null; try { parsed = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status(), body: parsed };
  }

  async upload(who: Who, link: { url: string; headers: Record<string, string> }, bytes: Uint8Array): Promise<number> {
    this.calls.push({ who, method: 'PUT', api: 'storage', path: '(signed link)', bodyKeys: [] });
    // From the browser on the dev web address (the waiting place's CORS); only the status comes back, never an error text (it could hold the address).
    return this.page.evaluate(async ({ url, headers, data }) => {
      try { return (await fetch(url, { method: 'PUT', headers, body: new Uint8Array(data) })).status; } catch { return 0; }
    }, { url: link.url, headers: link.headers, data: [...bytes] });
  }

  async list(who: Key): Promise<Listed[]> {
    const out: Listed[] = [];
    for (let p = 1; p < 200; p++) {
      const r = await this.send(who, 'employees', 'GET', `/v1/people?status=all&page=${p}`);
      if (r.status !== 200) break;
      for (const x of r.body?.people ?? []) out.push({ id: String(x.person_id), name: [x.preferred_name || x.first_name, x.last_name].filter(Boolean).join(' ') });
      if (p * (r.body?.page_size ?? 50) >= (r.body?.total ?? 0)) break;
    }
    return out;
  }

  private async as(who: Key): Promise<void> { if (this.current !== who) await this.enter(who); }

  async people(who: Key): Promise<string[]> {
    await this.as(who);
    await this.page.goto('/hr/people');
    // NH-369: the list may lag a new row by up to 60 seconds; an empty first page is read again for that long.
    let names: string[] = [];
    for (let n = 0; n < 7; n++) { names = await peopleNames(this.page); if (names.length) break; await this.page.waitForTimeout(10_000); await this.page.reload(); }
    return names;
  }

  async person(who: Key, id: string): Promise<PersonView> {
    await this.as(who);
    await this.page.goto(`/hr/people/${encodeURIComponent(id)}`);
    return personView(this.page);
  }

  async reach(prefix: string, items: string[]): Promise<Reach[]> {
    const name = this.names[this.current ?? 'hr'] ?? '';
    const out: Reach[] = [];
    for (const item of items) out.push(await reachOf(this.page, phoneItem(this.page, prefix, item, name), `${prefix}: ${item}`));
    return out;
  }

  async picture(name: string): Promise<Picture> {
    const emails = Object.fromEntries((['hr', 'tf', 'hrB', 'adminB', 'managerB'] as const).map((k) => [k, this.logins[k].email]));
    const masks = masksOf(this.page);
    const addresses = await addressesShown(this.page, emails, masks);
    if (addresses.length) return { name, saved: false, addresses };
    mkdirSync(PICTURES_DIR, { recursive: true });
    await this.page.screenshot({ path: join(PICTURES_DIR, `${name}.png`), mask: masks, animations: 'disabled' });
    return { name, saved: true, addresses };
  }

  async wait(ms: number): Promise<void> { await this.page.waitForTimeout(ms); }
  log(line: string): void { console.log(`NH-398 walk: ${line}`); }
}
