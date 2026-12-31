import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { BrowserContext, Locator, Page, Route } from '@playwright/test';
import { ON_DEV, expect } from '../fixtures';
import { REPO } from '../infra-harness';
import { ENV, type Row } from '../nh-458/world';
import { COMPANY, P, enter, heading, test as desk, type World } from '../nh-459/world';
import { A, T, WHO, bodyOf, getAll, getOne, oneOf, people as findPeople, play, put, saved, settingRows, someone, statusOf, versions, worldOf, type Desk, type Played, type Step } from './world';

/**
 * NH-469 (HD-12) · Topics, one topic and Groups: the words, the page helpers and the server behind the pages (nh-469-page.spec.ts).
 *
 * The pages talk to the REAL helpDeskHr of this tree, running in one Node process beside the browser on the stand-in AWS (play.mjs --live), so an
 * answer here can never have a shape or a code the server does not give. A test may make a call fail, hold it, or let someone else save first.
 * Every person, company and word is invented. Nothing here calls AWS or any AI.
 */

// ---------------------------------------------------------------- the words of the spec, section 6 (10: W-1 to W-5 were taken under rule 7(a))
export const W = {
  title: 'Topics', crumb: 'Help desk', add: 'Add a topic', older: 'See older versions',
  line: (n: number) => `What employees can ask about, and who answers. ${n} on, up to 30.`,
  columns: ['Topic', 'Who answers', 'Extra questions', 'Reply within', 'Shown'],
  everyone: 'Everyone in HR', aPerson: 'A person', search: 'Search for a person', none: 'None', private: 'Something private', two: 'Two named people', nobody: 'Nobody yet', notSent: 'Not sent to HR',
  wrong: 'Something went wrong', again: 'Try again', failed: 'This could not be saved. Your changes are still here. Try again.', changed: 'Someone else changed this. Here is the latest.',
  seen: 'Employees see a change once you save it.', name: 'Name employees see', who: 'Who answers', within: 'Reply within', extra: 'Extra questions', upTo: 'Asked after the main question. Up to 8.', addQuestion: 'Add a question',
  required: 'This is required', tooLong: 'This is too long',
  /** The words Iggie has not seen yet (W-1 to W-5). They stand here only, so a later change is one line. */
  W1: { groups: 'Groups', add: 'Add a group', people: 'People in this group', person: 'Add a person' }, W2: 'Has not signed in yet',
  W3: { topic: 'Another topic already has this name.', group: 'Another group already has this name.' },
  W4: { long: 'Long answer', number: 'Number', choice: 'A choice', choices: 'Choices' }, W5: 'A topic still uses this group.',
} as const;
export const LIST = '/help-desk/settings/topics';
export const G1 = 'g-aaaaaaaaa1';
export const G2 = 'g-bbbbbbbbb2';
export const SAVER = 'Hennie Steyn';
/** The day of the rows a story starts with (OLD), and of every save made during a test, as the app writes a date. */
export const [OLD_DAY, NEW_DAY] = ['4 Jan 2027', '8 Jan 2027'];

/** The people of the company the Administrator can find. The Administrator's own record carries the name shown as "Saved by". */
export const FOLK: Row[] = [
  someone(A, 'admin-a', { first_name: 'Hennie', last_name: 'Steyn', job_title: 'Owner' }), someone(A, 'lerato-a', { first_name: 'Lerato', last_name: 'Mokoena', job_title: 'HR officer', department: 'Head office' }),
  someone(A, 'sizwe-a', { first_name: 'Sizwe', last_name: 'Khoza', job_title: 'Payroll clerk' }), someone(A, 'sine-a', { first_name: 'Sinenhlanhla', last_name: 'Zulu', job_title: 'Driver', sub: '' }),
  someone(A, 'gone-a', { first_name: 'Pieter', last_name: 'Botha', job_title: 'Clerk', status: 'LEFT' }), someone(A, 'hr2-a', { first_name: 'Nomsa', last_name: 'Dube' }),
];

// ---------------------------------------------------------------- the server behind the pages
type Call = { method: string; path: string; type?: string; body: any; status: number; aborted?: boolean };
type Rule = { method: string; path: RegExp; how: number | 'offline' | (() => Promise<void>); times: number };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, PUT, POST, DELETE, OPTIONS' };
export class Server {
  readonly calls: Call[] = [];
  /** Requests to a help desk address this card has no call for. */
  readonly strange: string[] = [];
  private child!: ChildProcess;
  private lines!: AsyncIterator<string>;
  private turn: Promise<unknown> = Promise.resolve();
  private rules: Rule[] = [];
  private over = false;

  start(rows: Desk, folk: Row[] = FOLK): void {
    this.child = spawn(process.execPath, ['--no-warnings', '--import', join(__dirname, '..', 'nh-458', 'stand-in', 'register.mjs'), join(__dirname, 'play.mjs'), '--live'], { cwd: REPO, stdio: ['pipe', 'pipe', 'inherit'] });
    this.lines = createInterface({ input: this.child.stdout! })[Symbol.asyncIterator]();
    this.child.stdin!.on('error', () => undefined);
    this.child.stdin!.write(`${JSON.stringify({ repo: REPO, envs: ENV, world: worldOf(rows, folk) })}\n`);
  }
  /** The test is over: a read the page still had under way gets no answer. */
  stop(): void { this.over = true; this.child?.kill(); }
  /** One request straight to the function, as another person (or this test) would make it. One at a time, in order. */
  ask(step: Step): Promise<Played> {
    const mine = this.turn.then(async () => {
      this.child.stdin!.write(`${JSON.stringify({ ...step, now: step.now ?? T.save })}\n`);
      const { value, done } = await this.lines.next();
      if (done) throw new Error('the stand-in server stopped');
      return JSON.parse(value) as Played;
    });
    this.turn = mine.catch(() => undefined);
    return mine;
  }
  /** Rows change behind the page's back (someone leaves, a sign-in is taken away). */
  async change(put: Partial<Record<'help_desk' | 'core_people', Row[]>>): Promise<void> { await this.ask({ ...getOne('topics'), put: put as never }); }
  /** The next `times` calls like this one fail (a status, or no connection), or something happens just before they reach the server. */
  next(method: string, path: RegExp, how: Rule['how'], times = 1): void { this.rules.push({ method, path, how, times }); }
  mend(): void { this.rules = []; }
  puts(type = 'topics'): Call[] { return this.calls.filter((c) => c.method === 'PUT' && c.type === type); }
  reads(): number { return this.calls.filter((c) => c.method === 'GET' && c.status === 200 && (c.type === 'topics' || c.path === '/settings')).length; }
  async install(context: BrowserContext): Promise<void> { await context.route((u) => /\/v1\/help-desk\/(settings|people)(\/|$)/.test(u.pathname), (r) => this.answer(r)); }

  private async answer(route: Route): Promise<void> {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const url = new URL(req.url());
    const path = url.pathname.replace(/^.*\/v1\/help-desk/, '');
    const method = req.method();
    const type = /^\/settings\/([a-z-]+)/.exec(path)?.[1];
    const call: Call = { method, path, ...(type ? { type } : {}), body: req.postData() ? JSON.parse(req.postData()!) : undefined, status: 0 };
    const send = (status: number, body: string) => { call.status = status; this.calls.push(call); return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'no-store', 'content-type': 'application/json' }, body }).catch(() => undefined); };
    if (!/^Bearer eyJ/.test(req.headers()['authorization'] ?? '')) return void (await send(401, '{"message":"Unauthorized"}'));
    const rule = this.rules.find((x) => x.times > 0 && x.method === method && x.path.test(path));
    if (rule) {
      rule.times -= 1;
      if (rule.how === 'offline') { call.aborted = true; this.calls.push(call); return route.abort('internetdisconnected').catch(() => undefined); }
      if (typeof rule.how === 'number') return void (await send(rule.how, '{"message":"Internal Server Error"}'));
      await rule.how();
    }
    const query = Object.fromEntries(url.searchParams);
    const step: Step | null = method === 'GET' && path === '/settings' ? getAll()
      : method === 'GET' && path === '/people' ? findPeople(undefined, WHO.admin, {}, { query })
      : method === 'GET' && type && path === `/settings/${type}` ? getOne(type)
      : method === 'GET' && type && path === `/settings/${type}/versions` ? { ...versions(type), event: withQuery(versions(type).event, query) }
      : method === 'PUT' && type && path === `/settings/${type}` ? { ...put(type, 0, null), event: withBody(put(type, 0, null).event, call.body) } : null;
    if (!step) { this.strange.push(`${method} ${path}`); return void (await send(404, '{"message":"Not Found"}')); }
    if (this.over) return route.abort().catch(() => undefined);
    const r = await this.ask(step).catch((e: unknown) => { if (this.over) return null; throw e; });
    if (!r) return route.abort().catch(() => undefined);
    await send(r.threw ? 500 : (statusOf(r) as number), r.threw ? '{"message":"Internal Server Error"}' : r.value.body);
  }
}
const withBody = (event: unknown, body: unknown) => ({ ...(event as object), body: JSON.stringify(body) });
const withQuery = (event: unknown, queryStringParameters: unknown) => ({ ...(event as object), queryStringParameters });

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
let std: { topics: any[] } | null = null;
/** The standard topics as the code answers them, changed for this story. */
export function topics(change: (t: any[], by: (id: string) => any) => void = () => {}): { topics: any[] } {
  std ??= oneOf(play([getOne('topics')])[0]!, 'topics')?.value as { topics: any[] };
  const v = JSON.parse(JSON.stringify(std)) as { topics: any[] };
  change(v.topics, (id) => v.topics.find((t) => t.id === id));
  return v;
}
export const nameOf = (v: { topics: any[] }, id: string): string => v.topics.find((t) => t.id === id).name;
/** The saved topics as the server has them now. */
export const stored = async (s: Server, type = 'TOPICS'): Promise<any> => settingRows(await s.ask(getOne('topics')), A).find((r) => r.sk === `${type}#ACTIVE`)?.['value'];
/** Another Administrator saves in between. */
export async function theySave(s: Server, type: 'topics' | 'groups', change: (value: any) => void): Promise<void> {
  const now = oneOf(await s.ask(getOne(type)), type);
  const value = JSON.parse(JSON.stringify(now.value));
  change(value);
  const r = await s.ask(put(type, now.version, value));
  expect(statusOf(r), `the other save: ${JSON.stringify(bodyOf(r))}`).toBe(200);
}
export { A, T, saved, someone, type Desk };

// ---------------------------------------------------------------- the page
/** Signs the Administrator in and opens the Topics page (or one topic). */
export async function openTopics(w: World, s: Server, rows: Desk, at = LIST, folk: Row[] = FOLK): Promise<void> {
  s.start(rows, folk);
  w.desk.mode = 'open-200';
  await enter(w, P.admin);
  await w.page.goto(at);
  await expect(heading(w.page), 'the heading').toHaveText(W.title);
}
export const main = (page: Page): Locator => page.locator('main');
export const rows = (page: Page): Locator => main(page).locator('table tbody tr');
export const row = (page: Page, name: string): Locator => rows(page).filter({ has: page.getByRole('switch', { name, exact: true }) });
/** What a person reads in each row: topic, who answers, extra questions, reply within, on or off. The word and the switch must agree. */
export async function table(page: Page): Promise<string[][]> {
  return rows(page).evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll('td, th')].map((c, i) => {
    const words = ((c as HTMLElement).innerText ?? '').replace(/\s+/g, ' ').trim();
    const box = c.querySelector<HTMLInputElement>('[role="switch"]');
    if (i !== 4 || !box) return (i === 0 ? c.querySelector('a')?.textContent?.trim() : undefined) ?? words;
    const name = (tr.querySelector('a') ?? tr.querySelector('td, th'))?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const word = words.replace(name, '').trim();
    const on = box.checked ?? box.getAttribute('aria-checked') === 'true';
    return word === (on ? 'On' : 'Off') ? word : `${word}, but the switch says otherwise`;
  })));
}
/** One cell of a topic's row (1 who answers, 2 extra questions, 3 reply within, 4 on or off), or nothing while the list is being drawn. */
export const cell = async (page: Page, name: string, i: number): Promise<string | undefined> => (await table(page)).find((r) => r[0] === name)?.[i];
export const switchOf = (page: Page, name: string): Locator => main(page).getByRole('switch', { name, exact: true });
export const dialog = (page: Page, name?: string): Locator => (name === undefined ? page.getByRole('dialog') : page.getByRole('dialog', { name, exact: true }));
/** The list has been read and drawn. */
export const ready = (page: Page): Promise<void> => expect(rows(page).first(), 'the table').toBeVisible();
export async function openTopic(page: Page, name: string): Promise<Locator> {
  await main(page).getByRole('link', { name, exact: true }).click();
  const d = dialog(page, name);
  await expect(d, `the drawer of ${name}`).toBeVisible();
  return d;
}
export const field = (d: Locator, name: string): Locator => d.getByRole('textbox', { name, exact: true });
export const whoAnswers = (d: Locator): Locator => d.getByRole('combobox', { name: W.who, exact: true });
export const chosen = (l: Locator): Promise<string> => l.evaluate((e) => (e as HTMLSelectElement).selectedOptions[0]?.textContent?.trim() ?? '');
export const optionsOf = (l: Locator): Promise<string[]> => l.locator('option').evaluateAll((os) => os.map((o) => (o.textContent ?? '').trim()));
export const save = (d: Locator): Promise<void> => d.getByRole('button', { name: 'Save', exact: true }).click();
/** The search box in this part of the drawer. */
export const searchBox = (d: Locator): Locator => d.getByPlaceholder(W.search).or(d.getByRole('combobox', { name: W.search, exact: true })).first();
export const found = (page: Page, name: string): Locator => page.getByRole('option').filter({ hasText: name });
export async function pickPerson(page: Page, box: Locator, typed: string, name: string): Promise<void> {
  await box.fill('');
  await box.pressSequentially(typed);
  await found(page, name).click();
}
/** The words stand at a control with this name: a screen reader says them with it, and they can be seen. */
export async function saysAt(d: Locator, control: Locator, words: string, what: string): Promise<void> {
  await expect(control, `${what}: "${words}" is said with the field`).toHaveAccessibleDescription(new RegExp(words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  await expect(d.getByText(words, { exact: true }).first(), `${what}: and shown`).toBeVisible();
}
/** The words are on the screen, where the person sees them without scrolling (T-469.9). */
export async function says(l: Locator, words: string, what: string): Promise<void> {
  await expect(l.getByText(words, { exact: true }).first(), what).toBeVisible();
  await expect(l.getByText(words, { exact: true }).first(), `${what}: in view without scrolling`).toBeInViewport();
}
/** The value of a save without the "since" the server ignores. */
export const plain = (v: unknown): any => JSON.parse(JSON.stringify(v, (k, x) => (k === 'since' ? undefined : x)));
export { COMPANY, P, heading };
