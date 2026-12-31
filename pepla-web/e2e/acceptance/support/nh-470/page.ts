import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { BrowserContext, Locator, Page, Route } from '@playwright/test';
import { ON_DEV, expect } from '../fixtures';
import { REPO } from '../infra-harness';
import { inSight } from '../nh-380-page/team';
import { ENV, company } from '../nh-458/world';
import { COMPANY, P, enter, heading, test as desk, type Person, type World } from '../nh-459/world';
import { people as findPeople } from '../nh-469/world';
import { A, WHO, active, bodyOf, confirm, getAll, getOne, hrList, opening, put, readyCall, saved as savedAt, someone, standard, statusOf, theWorld, versions, type Desk, type Played, type Row, type Step, type User } from './world';

/**
 * NH-470 (HD-13) · Reply times and emails, Private matters, Open the help desk to staff: the words, the page helpers and the server behind the pages.
 *
 * The pages talk to the REAL helpDeskHr of this tree, running in one Node process beside the browser on the stand-in AWS (play.mjs --live), so an
 * answer here can never have a shape or a code the server does not give. A test may make a call fail, hold it, or change something just before it.
 * The company's country comes from the same company row the server reads; the Administrator's own company page call (NH-391) answers it too.
 * Both clocks are the real one: a stand-in "holds today" on the page and in the server at the same time. Every person and word is invented.
 */

// ---------------------------------------------------------------- the words (spec sections 7 to 9 and 12)
export const W = {
  crumb: 'Help desk', wrong: 'Something went wrong', again: 'Try again', save: 'Save changes', older: 'See older versions', live: 'Live',
  failed: 'This could not be saved. Your changes are still here. Try again.', changed: 'Someone else changed this. Here is the latest.', required: 'This is required', tooLong: 'This is too long',
  notSigned: 'Has not signed in yet', phone: 'Use numbers and spaces only, like 081 234 5678.',
  times: { title: 'Reply times and emails', card: 'Reply time', line: 'Employees see this when they send a question.', within: 'HR replies within', unit: 'working days', remind: 'Remind HR the day before a reply is due' },
  emails: { card: 'Emails to employees', line: 'An email never repeats the question or the answer. It links back here.', all: { received: 'We received your question', replied: 'HR replied', ask_back: 'HR needs something from you', closed: 'Your question was closed' } },
  keep: { card: 'How long questions are kept', field: 'Delete closed questions after' }, standard: 'Go back to the standard settings',
  private: { title: 'Private matters', line: 'Who employees can speak to when it is private, or about someone in HR.', card: 'Two people', hint: 'At least one must be outside HR.', first: 'First person', second: 'Second person', phone: 'Phone', not: (n: string) => `${n} is not in HR`, outside: 'Someone outside the company' },
  open: { title: 'Open the help desk to staff', line: 'Employees see nothing until you do this.', card: 'Before you open it', count: (n: number) => (n === 5 ? /^(All 5|5 of 5) ready$/ : `${n} of 5 ready`), all: 'Open to all staff', test: 'Send a test question',
    rows: (n: number) => [`Check the ${n} topics`, 'Say who answers each topic', 'Name two people for private matters', 'Publish at least one company answer', 'Send yourself a test question'] },
  /** The words Iggie has not seen yet (W-1 to W-14, rule 7(a)). They stand here only, so a later change is one line. */
  W1: { field: 'Working days', days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], none: 'Choose at least one day.' },
  W2: { card: 'Words employees see', welcome: 'Welcome line', after: 'Line after sending', hint: '{days} and {date} are filled in for each question.', other: 'Use only {days} and {date} in brackets.' },
  W3: 'Nothing is deleted yet. We keep your choice for when this starts.',
  W4: { card: 'When HR is away', add: 'Add a stand-in', away: 'Who is away', by: 'Who stands in', from: 'From', to: 'To', now: 'On now', line: (by: string, away: string) => `${by} for ${away}`, none: 'Nobody is standing in.' },
  W5: { hint: 'They can read questions that come in between these dates. Hand over questions that are already waiting before you go.', two: 'Choose two different people.', dates: 'Check the dates.', overlap: 'Someone already stands in on some of these days.' },
  W6: 'Your reply time, emails, words and how long questions are kept go back to how they started.',
  W7: { check: 'Check these two people. Employees may tell them private things.', confirm: 'Confirm', by: (n: string, d: string) => `Confirmed by ${n}, ${d}`, elsewhere: 'The two people for private matters have changed. Check and confirm them.' },
  W8: 'Show this to employees',
  W9: { outside: 'One of them must be outside HR.', two: 'Choose two different people.', need: 'Name two people while the help desk is open.', gone: (n: string) => `${n} can no longer be one of the two. Choose someone else.` },
  W10: 'These are right', W11: (n: number) => (n === 1 ? /^1 of them ha(s|ve) not signed in yet\.$/ : `${n} of them have not signed in yet.`), W12: 'Someone in HR can send it.',
  W13: { open: 'The help desk is open to staff', by: (n: string, d: string) => `Opened by ${n}, ${d}`, close: 'Close to staff', ask: 'Close the help desk to staff?', what: 'Employees will not see Ask HR or their questions until you open it again. Nothing is deleted.' },
  W14: { seen: 'Employees see their name, job, phone and email.', none: 'No email address' },
} as const;
export const AT = { times: '/help-desk/settings/times', private: '/help-desk/settings/private', open: '/help-desk/settings/open' } as const;

// ---------------------------------------------------------------- days
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2027-01-08": today in South Africa, some days on or back. */
export const day = (n = 0, now = Date.now()): string => new Date(now + 2 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
/** A day as the app writes it: "8 Jan 2027". */
export const wordsOf = (d: string): string => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
/** The day of a save made during a test, as the app writes it. */
export const now = (): string => wordsOf(day());
const BEFORE = '2026-12-01T09:00:00.000Z';
export const BEFORE_DAY = '1 Dec 2026';
export const saved = (type: string, value: unknown, more: { by?: string | null; at?: string; older?: { value: unknown; by?: string }[]; confirmed?: boolean } = {}): Row[] =>
  savedAt(A, type as never, value, { ...more, at: more.at ?? BEFORE }).map((r, _i, all) => (more.confirmed && r['version'] === all[0]!['version'] ? { ...r, confirmed: true } : r));

// ---------------------------------------------------------------- people
export const SAVER = 'Hennie Steyn';
/** hr-a and hr2-a are in the HR group of the sign-in list, the others are not. */
export const FOLK: Row[] = [
  someone(A, 'admin-a', { first_name: 'Hennie', last_name: 'Steyn', job_title: 'Owner' }), someone(A, 'hr-a', { first_name: 'Lerato', last_name: 'Mokoena', job_title: 'HR officer', department: 'Head office' }),
  someone(A, 'hr2-a', { first_name: 'Nomsa', last_name: 'Dube', job_title: 'HR officer' }), someone(A, 'sizwe-a', { first_name: 'Sizwe', last_name: 'Khoza', job_title: 'Payroll clerk' }),
  someone(A, 'zanele-a', { first_name: 'Zanele', last_name: 'Mthembu', job_title: 'Site manager', work_email: undefined }), someone(A, 'sine-a', { first_name: 'Sinenhlanhla', last_name: 'Zulu', job_title: 'Driver', sub: '' }),
];
export const NAME = { hr: 'Lerato Mokoena', hr2: 'Nomsa Dube', sizwe: 'Sizwe Khoza', zanele: 'Zanele Mthembu', sine: 'Sinenhlanhla Zulu', admin: SAVER } as const;
export const JOB: Record<string, string> = { [NAME.hr]: 'HR officer', [NAME.hr2]: 'HR officer', [NAME.sizwe]: 'Payroll clerk', [NAME.zanele]: 'Site manager' };
const ID = { [NAME.hr]: 'hr-a', [NAME.hr2]: 'hr2-a', [NAME.sizwe]: 'sizwe-a', [NAME.zanele]: 'zanele-a' } as Record<string, string>;
export const idOf = (name: string): string => ID[name]!;
/** One of the two people as the server keeps them. */
export const kept = (name: string, more: Record<string, unknown> = {}) => ({ person_id: idOf(name), name, job_title: JOB[name], email: name === NAME.zanele ? null : `${idOf(name)}@nh458.example`, phone: '082 555 0134', in_hr: [NAME.hr, NAME.hr2].includes(name as never), ...more });
export const TWO = { people: [kept(NAME.hr), kept(NAME.sizwe)], outside_route: true };

// ---------------------------------------------------------------- the server behind the pages
export type Call = { method: string; path: string; type?: string; body: any; status: number };
type Rule = { method: string; path: RegExp; how: number | 'offline' | (() => Promise<void>); times: number };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type, idempotency-key', 'access-control-allow-methods': 'GET, PUT, POST, PATCH, DELETE, OPTIONS' };
const json = { ...CORS, 'cache-control': 'no-store', 'content-type': 'application/json' };
export class Server {
  readonly calls: Call[] = [];
  /** Requests to a help desk address the pages have no reason to call. */
  readonly strange: string[] = [];
  country = 'ZA';
  private child!: ChildProcess;
  private lines!: AsyncIterator<string>;
  private turn: Promise<unknown> = Promise.resolve();
  private rules: Rule[] = [];
  private over = false;

  start(rows: Desk, more: { folk?: Row[]; only?: boolean; users?: User[]; country?: string } = {}): void {
    this.country = more.country ?? 'ZA';
    const world = theWorld(rows, more.folk ?? FOLK, more.only ?? false, more.users, [company(A, { country: this.country })]);
    this.child = spawn(process.execPath, ['--no-warnings', '--import', join(__dirname, '..', 'nh-458', 'stand-in', 'register.mjs'), join(__dirname, 'play.mjs'), '--live'], { cwd: REPO, stdio: ['pipe', 'pipe', 'inherit'] });
    this.lines = createInterface({ input: this.child.stdout! })[Symbol.asyncIterator]();
    this.child.stdin!.on('error', () => undefined);
    this.child.stdin!.write(`${JSON.stringify({ repo: REPO, envs: ENV, world: { ...world, now: new Date().toISOString() } })}\n`);
  }
  /** The test is over: a read the page still had under way gets no answer. */
  stop(): void { this.over = true; this.child?.kill(); }
  /** One request straight to the function, as another person (or this test) would make it. One at a time, in order. */
  ask(step: Step): Promise<Played> {
    const mine = this.turn.then(async () => {
      this.child.stdin!.write(`${JSON.stringify({ ...step, now: step.now ?? new Date().toISOString() })}\n`);
      const { value, done } = await this.lines.next();
      if (done) throw new Error('the stand-in server stopped');
      return JSON.parse(value) as Played;
    });
    this.turn = mine.catch(() => undefined);
    return mine;
  }
  /** Rows or the sign-in list change behind the page's back. */
  async change(more: Partial<Step>): Promise<void> { await this.ask(getOne('open', WHO.admin, more)); }
  /** The next `times` calls like this one fail (a status, or no connection), or something happens just before they reach the server. */
  next(method: string, path: RegExp, how: Rule['how'], times = 1): void { this.rules.push({ method, path, how, times }); }
  mend(): void { this.rules = []; }
  sent(method: string, path: string): Call[] { return this.calls.filter((c) => c.method === method && c.path === path); }
  puts(type: string): any[] { return this.sent('PUT', `/settings/${type}`).map((c) => c.body); }
  /** Everything the page changed or tried to change. */
  changes(): Call[] { return this.calls.filter((c) => c.method !== 'GET'); }
  async stored(type: string): Promise<any> { return active(await this.ask(getOne('open')), type); }
  async install(context: BrowserContext): Promise<void> {
    await context.route((u) => /\/v1\/help-desk\/(settings|people)(\/|$)/.test(u.pathname), (r) => this.answer(r));
    await context.route((u) => u.pathname.endsWith('/v1/admin/company/details'), (r) => (r.request().method() === 'OPTIONS' ? r.fulfill({ status: 204, headers: CORS })
      : r.fulfill({ status: 200, headers: json, body: JSON.stringify({ details: { name: COMPANY, country: this.country, registration_number: null, address: null, size: null }, version: 1, history: [] }) })));
  }

  private async answer(route: Route): Promise<void> {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const url = new URL(req.url());
    const path = url.pathname.replace(/^.*\/v1\/help-desk/, '');
    const method = req.method();
    const [, type, tail] = /^\/settings\/([a-z-]+)(?:\/([a-z]+))?$/.exec(path) ?? [];
    const call: Call = { method, path, ...(type ? { type } : {}), body: req.postData() ? JSON.parse(req.postData()!) : undefined, status: 0 };
    const send = (status: number, body: string) => { call.status = status; this.calls.push(call); return route.fulfill({ status, headers: json, body }).catch(() => undefined); };
    if (!/^Bearer eyJ/.test(req.headers()['authorization'] ?? '')) return void (await send(401, '{"message":"Unauthorized"}'));
    const rule = this.rules.find((x) => x.times > 0 && x.method === method && x.path.test(path));
    if (rule) {
      rule.times -= 1;
      if (rule.how === 'offline') { this.calls.push(call); return route.abort('internetdisconnected').catch(() => undefined); }
      if (typeof rule.how === 'number') return void (await send(rule.how, '{"message":"Internal Server Error"}'));
      await rule.how();
    }
    const query = Object.fromEntries(url.searchParams);
    const step: Step | null = method === 'GET' && path === '/settings' ? getAll()
      : method === 'GET' && path === '/people' ? (findPeople(undefined, WHO.admin, {}, { query }) as Step)
      : path === '/settings/ready' ? (method === 'GET' ? readyCall() : null)
      : method === 'POST' && path === '/settings/open' ? sending(opening(0), call.body)
      : method === 'POST' && path === '/settings/private/confirm' ? sending(confirm(0), call.body)
      : method === 'GET' && type && !tail ? getOne(type)
      : method === 'GET' && type && tail === 'versions' ? { ...versions(type), event: { ...(versions(type).event as object), queryStringParameters: query } }
      : method === 'POST' && type && tail === 'standard' ? sending(standard(type, 0), call.body)
      : method === 'PUT' && type && !tail ? sending(put(type, 0, null), call.body) : null;
    if (!step) { this.strange.push(`${method} ${path}`); return void (await send(404, '{"message":"Not Found"}')); }
    if (this.over) return route.abort().catch(() => undefined);
    const r = await this.ask(step).catch((e: unknown) => { if (this.over) return null; throw e; });
    if (!r) return route.abort().catch(() => undefined);
    await send(r.threw ? 500 : (statusOf(r) as number), r.threw ? '{"message":"Internal Server Error"}' : r.value.body);
  }
}
const sending = (step: Step, body: unknown): Step => ({ ...step, event: { ...(step.event as object), body: JSON.stringify(body) } });

// ---------------------------------------------------------------- the test set-up
export const test = desk.extend<{ s: Server }>({
  s: async ({ w }, use) => {
    if (ON_DEV) return use(null as unknown as Server);
    const s = new Server();
    await s.install(w.page.context());
    await use(s);
    s.stop();
  },
});
/** Signs somebody in and opens one of the three pages. */
export async function openPage(w: World, s: Server, which: keyof typeof AT, rows: Desk = [], more: Parameters<Server['start']>[1] & { as?: Person } = {}): Promise<void> {
  s.start(rows, more);
  w.desk.mode = 'open-200';
  await enter(w, more.as ?? P.admin);
  await w.page.goto(AT[which]);
  await expect(heading(w.page), 'the heading').toHaveText(W[which].title);
}
export { COMPANY, P, heading, hrList, type Desk, type Row, type User };

// ---------------------------------------------------------------- the page
export const main = (page: Page): Locator => page.locator('main');
export const button = (l: Locator, name: string): Locator => l.getByRole('button', { name, exact: true });
export const text = (l: Locator, words: string | RegExp): Locator => (typeof words === 'string' ? l.getByText(words, { exact: true }) : l.getByText(words));
export const dialog = (page: Page, name?: string): Locator => (name === undefined ? page.getByRole('dialog') : page.getByRole('dialog', { name, exact: true }));
/** The card with this heading: the smallest box that holds the heading and more than it. */
export const card = (page: Page, name: string): Locator => main(page).locator('pp-card, section, pp-section-card, fieldset').filter({ has: page.getByRole('heading', { name, exact: true }) }).last();
/** The words are on the screen, where the person sees them without scrolling, not under anything. */
export async function says(l: Locator, words: string | RegExp, what: string): Promise<void> {
  await expect(text(l, words).first(), what).toBeVisible();
  await expect(text(l, words).first(), `${what}: in view without scrolling`).toBeInViewport();
}
const literal = (words: string) => new RegExp(words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
/** The words stand at a control with this name: a screen reader says them with it, and they can be seen. */
export async function saysAt(l: Locator, control: Locator, words: string, what: string): Promise<void> {
  await expect(control, `${what}: "${words}" is said with the field`).toHaveAccessibleDescription(literal(words));
  await expect(text(l, words).first(), `${what}: and shown`).toBeVisible();
}
/** It can be brought to the middle of the screen, where it is whole and nothing lies over it. */
export async function reach(page: Page, l: Locator, what: string): Promise<void> {
  await l.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await inSight(page, l, what);
}
export async function press(page: Page, l: Locator, what: string): Promise<void> {
  await reach(page, l, what);
  await l.click();
}
export const box = (l: Locator, name: string): Locator => l.getByRole('textbox', { name, exact: true });
export const sw = (l: Locator, name: string): Locator => l.getByRole('switch', { name, exact: true });
export const tick = (l: Locator, name: string): Locator => l.getByRole('checkbox', { name, exact: true });
/** The search box of a person: named by its label. */
export const who = (l: Locator, name: string): Locator => l.getByRole('combobox', { name, exact: true });
export async function pick(page: Page, l: Locator, field: string, name: string): Promise<void> {
  const b = who(l, field);
  await b.fill('');
  await b.pressSequentially(name.split(' ')[0]!.slice(0, 5));
  await page.getByRole('option').filter({ hasText: name }).click();
}
/** A date typed into its field the way the app writes it. */
export async function date(l: Locator, field: string, d: string): Promise<void> { const b = box(l, field); await b.fill(wordsOf(d)); await b.press('Tab'); }
