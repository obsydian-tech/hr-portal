import type { Locator, Page } from '@playwright/test';
import { DocumentsFake, storedEmployee, type FakePerson } from '../documents-fake';
import { ON_DEV } from '../fixtures';
import { WHO, enter, quiet, type Who } from '../rec-ui/harness';
import { P as OFFERS_P, expect, test as base } from '../rec-ui-04/offers-fake';
import { AskFake } from './ask-fake';

/**
 * NH-304 (ASK-REC-01) · The people, the fakes and the page helpers of nh-304.spec.ts. Nothing here is application code.
 * Spec: onboarding-cards/specs/NH-304.md. Notes: ../../cards/nh-304.md.
 *
 * It is the Recruitment screens' harness (support/rec-ui/harness.ts: Cognito, the modules answer, the TalentFlow API) with REC-UI-04's
 * offers fake (support/rec-ui-04/offers-fake.ts, so /hire/offers draws for a Recruiter and for an offers approver), all used as they are,
 * plus three things of this card:
 *   - `ask`: AskFake (./ask-fake.ts), every Ask Batsi call, two assistants;
 *   - `docs`: the onboarding documents fake, so an HR person page draws (AC-2);
 *   - `models`: every request the browser makes to a model host (Bedrock, Anthropic, OpenAI, Google AI). The test fails if there is one.
 */

/** The callers of the spec (company A has Recruitment and Ask Batsi on). */
export const R1: Who = WHO.recruiterA;
/** A second Recruiter of A (AC-13). */
export const R2: Who = WHO.recruiter2A;
/** HR with the Approve offers tick and no Recruitment tick (spec "H1"). */
export const H1: Who = OFFERS_P.approverHr;
/** The Approve offers tick only, not HR (spec "P1"). Lands on /start. */
export const P1: Who = OFFERS_P.approver;

/** An onboarding person for the person page of AC-2 and AC-4. */
export const PERSON: FakePerson = {
  employee: storedEmployee({ first_name: 'Kagiso', last_name: 'Molefe', job_title: 'Payroll Clerk', department: 'Finance' }),
  documents: [],
};
export const PERSON_PATH = `/hr/employees/${PERSON.employee.employee_id}`;
export const FULL_PAGE = '/hr/ask-batsi';

/** The Recruitment pages of rule 1 that draw with the harness's data (a candidate of company A, an offer of the offers fake). */
export const REC_PAGES = ['/hire/roles', '/hire/roles/new', '/hire/pipeline', '/hire/candidates', '/hire/candidates/old-system', '/hire/candidates/cand-bongani', '/hire/offers', '/hire/offers/new', '/hire/waiting', '/hire/why/tile-nh304'];

/** The words. The three starters are Iggie's (5 Dec, item 8, approved); the rest are today's (CHAT-01 words.json). Nothing else is new. */
export const W = {
  starters: ['Which candidates are waiting on me?', 'Which interviews still need feedback?', 'Which offers expire this week?'] as const,
  docs: 'Who hasn’t sent their documents?',
  ready: (first: string) => `Is ${first} ready to start on Monday?`,
  risk: 'Which candidates are at risk?',
  notOn: 'Ask Batsi is not switched on for your company.',
  notOnNext: 'Ask your administrator to switch it on.',
  error: 'I could not answer that. Try again in a few minutes.',
  retry: 'Try again',
  limit: (n: number) => `You have reached the hourly limit for questions. Try again in ${n} minutes.`,
  today: 'Looking at Today',
  newChat: 'New chat',
  expand: 'Open as a full page',
  back: 'Back to Today',
  deleteChat: 'Delete chat',
  deleteAll: 'Delete all my chats',
  chats: 'Chats',
  launcher: 'Modules',
};

const MODEL_HOST = /bedrock|anthropic|openai|generativelanguage|aiplatform|googleapis\.com\/.*(gemini|generate)/i;

type Fx = { ask: AskFake | null; docs: DocumentsFake | null; models: string[] };
export const test = base.extend<Fx>({
  ask: [
    async ({ context, baseURL, now }, use) => {
      if (ON_DEV) return use(null);
      const fake = new AskFake(new URL(baseURL!).origin);
      fake.now = () => new Date(now as number);
      await fake.install(context);
      await use(fake);
      expect(fake.violations, 'every Ask Batsi call carries the sign-in and nothing else (rule 4)').toEqual([]);
    },
    { auto: true },
  ],
  docs: [
    async ({ context, baseURL }, use) => {
      if (ON_DEV) return use(null);
      const fake = new DocumentsFake(new URL(baseURL!).origin);
      fake.add(PERSON);
      await fake.install(context);
      await use(fake);
    },
    { auto: true },
  ],
  models: [
    async ({ context }, use) => {
      const seen: string[] = [];
      context.on('request', (r) => { const u = new URL(r.url()); if (MODEL_HOST.test(u.hostname + u.pathname)) seen.push(r.url()); });
      await use(seen);
      expect(seen, 'no request reaches a model host (rule 14)').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

// ---------------------------------------------------------------- things found by their words

export const isPhone = (page: Page): boolean => (page.viewportSize()?.width ?? 1280) < 768;
export const askButton = (page: Page): Locator => page.locator('pp-top-navigation').getByRole('button', { name: /^Ask Batsi/ });
export const panel = (page: Page): Locator => page.getByRole('dialog', { name: 'Ask Batsi', exact: true }); // NH-387 moved the panel title to "Ask Batsi" (W-1)
export const log = (scope: Page | Locator): Locator => scope.getByRole('log', { name: 'Conversation with Batsi' });
export const composer = (scope: Page | Locator): Locator => scope.getByRole('textbox', { name: 'Message Batsi' });
export const sendButton = (scope: Page | Locator): Locator => scope.getByRole('button', { name: 'Send', exact: true });
export const starterList = (scope: Page | Locator): Locator => scope.getByRole('list', { name: 'Tasks Batsi can do' });
export const starterRows = (scope: Page | Locator): Locator => starterList(scope).locator('.pp-agent-panel__suggestion');
export const starter = (scope: Page | Locator, label: string): Locator => starterList(scope).getByRole('button', { name: label, exact: true });
export const said = (scope: Page | Locator, text: string): Locator => scope.getByText(text, { exact: true });
export const chatNav = (page: Page): Locator => page.getByRole('navigation', { name: W.chats, exact: true });
export const entry = (page: Page, name: string): Locator => chatNav(page).getByRole('link', { name, exact: true }).or(chatNav(page).getByRole('button', { name, exact: true }));
export const norm = (s: string): string => s.replace(/[\s ]+/g, ' ').trim();

/** Signs in and waits for the first page the app sends that person to. */
export async function signedIn(page: Page, fx: { signIn: any; cognito: any; modules: any; hire: any }, who: Who): Promise<void> {
  await enter(page, fx.signIn, fx.cognito, fx.modules, fx.hire, who);
}

/** Goes to a page inside the app (an in-app move, so the visit and its conversation stay) and waits for the top bar. */
export async function goTo(page: Page, path: string): Promise<void> {
  await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate', { state: null })); }, path);
  await expect(page).toHaveURL(new RegExp(`${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
  await expect(page.locator('pp-top-navigation')).toBeVisible();
}

/** Loads a page in the browser (a typed address) and waits for its top bar. */
export async function load(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.locator('pp-top-navigation')).toBeVisible();
}

/** Opens the side panel from the top bar. */
export async function openPanel(page: Page): Promise<Locator> {
  await askButton(page).click();
  await expect(panel(page)).toBeVisible();
  return panel(page);
}

/** Types a question in this scope's message box and sends it; waits for the answer's words. */
export async function ask(scope: Page | Locator, question: string, answer?: string | RegExp): Promise<void> {
  await composer(scope).fill(question);
  await sendButton(scope).click();
  await expect(log(scope).getByText(question, { exact: true }).first()).toBeVisible();
  if (answer) await expect(log(scope).getByText(answer).first()).toBeVisible();
}

/** The starter rows' words, in order. */
export async function startersOf(scope: Page | Locator): Promise<string[]> {
  if (!(await starterList(scope).count())) return [];
  return (await starterRows(scope).allInnerTexts()).map(norm);
}

// ---------------------------------------------------------------- the full page's list on a phone, and where things are

export const menuButton = (page: Page): Locator => page.getByRole('button', { name: 'Open menu', exact: true });
async function listShown(page: Page): Promise<boolean> {
  if (!(await chatNav(page).count())) return false;
  return chatNav(page).first().evaluate((e) => {
    const r = e.getBoundingClientRect();
    const style = getComputedStyle(e);
    return style.visibility !== 'hidden' && style.display !== 'none' && r.width > 0 && r.left >= -2 && r.right > 40 && r.left < window.innerWidth - 40;
  });
}
async function settled(page: Page): Promise<void> {
  if (!(await chatNav(page).count())) return;
  let last = NaN;
  for (let i = 0; i < 20; i++) {
    const left = await chatNav(page).first().evaluate((e) => Math.round(e.getBoundingClientRect().left));
    if (left === last) return;
    last = left;
    await page.waitForTimeout(120);
  }
}
/** On a phone the full page's chat list is behind the top bar's menu button (CHAT-14). */
export async function ensureList(page: Page): Promise<void> {
  if (!isPhone(page)) return;
  await settled(page);
  if (await listShown(page)) return;
  await menuButton(page).click();
  await expect.poll(() => listShown(page), { message: 'the list opened' }).toBe(true);
  await settled(page);
}
export async function closeList(page: Page): Promise<void> {
  if (!isPhone(page)) return;
  await settled(page);
  if (!(await listShown(page))) return;
  await menuButton(page).click();
  await expect.poll(() => listShown(page), { message: 'the list closed' }).toBe(false);
}

/** The thing is drawn, inside the screen, and nothing else (the top bar included) lies over its middle. */
export async function inView(l: Locator, what: string): Promise<void> {
  await expect(l, `${what} is shown`).toBeVisible();
  await l.scrollIntoViewIfNeeded();
  const r = await l.evaluate((el) => {
    const b = el.getBoundingClientRect();
    const x = Math.min(Math.max(b.left + b.width / 2, 1), innerWidth - 1), y = Math.min(Math.max(b.top + Math.min(b.height / 2, 12), 1), innerHeight - 1);
    const hit = document.elementFromPoint(x, y);
    const bar = document.querySelector('pp-top-navigation');
    const underBar = !!bar && !el.closest('pp-top-navigation') && !!hit && bar.contains(hit);
    return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, w: innerWidth, h: innerHeight, mine: !!hit && (el === hit || el.contains(hit) || hit.contains(el)), underBar, hit: hit ? `${hit.tagName.toLowerCase()}.${String(hit.className).slice(0, 40)}` : 'nothing' };
  });
  expect(r.left, `${what} starts inside the width`).toBeGreaterThanOrEqual(-0.5);
  expect(r.right, `${what} ends inside the width`).toBeLessThanOrEqual(r.w + 0.5);
  expect(r.top, `${what} starts on screen`).toBeGreaterThanOrEqual(-0.5);
  expect(r.bottom, `${what} ends on screen`).toBeLessThanOrEqual(r.h + 0.5);
  expect(r.underBar, `${what} is not under the top bar`).toBe(false);
  expect(r.mine, `${what} is not covered (found ${r.hit})`).toBe(true);
}

export { quiet };
