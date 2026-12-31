import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import AxeBuilder from '@axe-core/playwright';
import type { BrowserContext, Locator, Page, Route } from '@playwright/test';
import { ON_DEV, expect } from '../fixtures';
import { inSight, sideways } from '../nh-380-page/team';
import { CALLS } from '../nh-458/calls';
import { eventOf } from '../nh-458/world';
import { COMPANY, P, enter, test as desk, type Person, type World } from '../nh-459/world';
import { REPO } from '../infra-harness';
import { made as item } from '../nh-461/world';
import { watchErrors } from '../rec-ui/harness';
import { A, NOW, PLAY, REGISTER, WHO, bodyOf, headOf, human, note, reply, statusOf, story, type Played, type Step } from './world';
import type { Row } from '../nh-458/world';

/**
 * NH-466 (HD-09) · HR's two pages: the words, the page helpers and the server behind the pages (nh-466-page.spec.ts).
 *
 * The pages talk to the REAL helpDeskHr of this tree, running in one Node process beside the browser on the stand-in AWS (play.mjs --live), so an answer here
 * can never have a shape or a code the server does not give. A test may make a call fail, hold it, or let a colleague go first. It is Monday 11 January
 * 2027, 09:14 in South Africa. Every person, company and word is invented. Nothing here calls AWS or any AI.
 */

// ---------------------------------------------------------------- the words: the three drawn screens, the spec's section 6, and W-1 to W-13 of its section 11
export const W = {
  title: 'Questions', wrong: 'Something went wrong', again: 'Try again', everyone: 'Everyone in HR', nobody: 'Nobody yet', noTopic: 'No topic', anyone: 'Anyone in HR', allTopics: 'All topics',
  topic: 'Topic', answeredBy: 'Answered by', columns: ['Question', 'From', 'Topic', 'Answered by', 'Asked', 'Reply by'], waiting: (n: number | string) => `${n} waiting for HR`, late1: 'Late by 1 day', today: 'Today',
  sees: 'Everyone in HR can see this', limit: 'Limit who can see it', messages: 'Messages', replyTo: 'Reply to Sipho', yourReply: 'Your reply', sendReply: 'Send the reply', askHim: 'Ask Sipho something', addNote: 'Add a note only HR sees',
  record: 'Open the full record', help: 'Answers that may help', opened: 'Who opened this', who: 'Who answers?', aPerson: 'A person', replySent: 'Reply sent', required: 'This is required', tooLong: 'This is too long',
  changed: 'This page has changed. Check it and send it again.', notSent: 'This could not be sent. Your changes are still here. Try again.', notSaved: 'This could not be saved. Your changes are still here. Try again.',
  /** The words Iggie has not seen yet. They stand here only, so a later change is one line. */
  W1: { employee: 'Last message', closed: 'Closed' }, W2: 'Limited', W3: 'No questions here', W4: 'Only the first 300 questions were searched. Choose a topic to narrow it down.',
  W5: { also: (n: string) => `${n} can see this`, only: /^Only (.+) can see this$/ }, W6: { heading: 'Ask Sipho something', field: 'Your question', send: 'Send', cancel: 'Cancel' }, W7: { field: 'Your note', save: 'Save', cancel: 'Cancel', heading: 'Notes only HR sees' },
  W8: { button: 'Close this question', heading: 'Close this question?', line: 'Sipho can write back to open it again.', cancel: 'Cancel' }, W9: { choose: 'Choose who answers', line: 'They can read this question and reply to it.' }, W10: 'Question sent',
  W11: { line: (n: string) => `${n} does not have a list of questions. Send them the link.`, copy: 'Copy the link', copied: 'Copied' }, W12: { only: 'Only these people', already: 'Others may have read it already.', notYou: 'You will not be able to open it any more.' },
  W13: (n: number) => `Late by ${n} days`,
} as const;
export const LIST = '/help-desk/questions';
export const at = (id = 'q1') => `${LIST}/${id}`;

/** The people of the pages, by the ids of world.ts, under names a person would read. */
const NAMES: Record<string, [string, string, string]> = {
  'sipho-a': ['Sipho', 'Ndlovu', 'Forklift driver'], 'zodwa-a': ['Zodwa', 'Ngcobo', 'Packer'], 'hr-a': ['Nandi', 'Buthelezi', 'HR officer'], 'hrtwo-a': ['Lerato', 'Mokoena', 'HR manager'], 'hrthree-a': ['Palesa', 'Radebe', 'HR clerk'],
  'named-a': ['Lindiwe', 'Khumalo', 'Payroll clerk'], 'handed-a': ['Themba', 'Shezi', 'Site manager'], 'member-a': ['Ayesha', 'Jacobs', 'Bookkeeper'], 'second-a': ['Johan', 'Botha', 'Stores clerk'], 'manager-a': ['Kagiso', 'Molefe', 'Warehouse manager'], 'standin-a': ['Busi', 'Gumede', 'Accountant'], 'away-a': ['Bongani', 'Zulu', 'Accountant'],
};
export const who = (id: string): string => NAMES[id]!.slice(0, 2).join(' ');
const FACTS: Record<string, unknown> = { manager_name: 'Kagiso Molefe', start_date: '2024-03-03', work_type: 'Permanent', department: 'Warehouse' };
export const FOLK: Row[] = Object.entries(NAMES).map(([id, [first_name, last_name, job_title]]) => human(A, id, { first_name, last_name, job_title, ...FACTS }));
export const folk = (id: string, more: Record<string, unknown>): Row => ({ ...FOLK.find((r) => r['person_id'] === id)!, ...more });
export { item };

// ---------------------------------------------------------------- the server behind the pages
type Call = { method: string; path: string; query: Record<string, string>; body: any; status: number };
type Rule = { method: string; path: RegExp; how: number | 'offline' | (() => Promise<void> | void); times: number };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, PUT, POST, DELETE, OPTIONS' };
export class Server {
  readonly calls: Call[] = [];
  /** Requests to a help desk address the function has no call for. */
  readonly strange: string[] = [];
  /** Who the browser is, on the server's side. */
  me = WHO.hr;
  private child!: ChildProcess;
  private lines!: AsyncIterator<string>;
  private turn: Promise<unknown> = Promise.resolve();
  private rules: Rule[] = [];
  private over = false;
  private clock = Date.parse(NOW);

  start(rows: Row[], people: Row[] = []): void {
    this.child = spawn(process.execPath, ['--no-warnings', '--import', REGISTER, PLAY, '--live'], { cwd: REPO, stdio: ['pipe', 'pipe', 'inherit'] });
    this.lines = createInterface({ input: this.child.stdout! })[Symbol.asyncIterator]();
    this.child.stdin!.on('error', () => undefined);
    this.child.stdin!.write(`${JSON.stringify(story(rows, [...FOLK, ...people]))}\n`);
  }
  /** The test is over: a read the page still had under way gets no answer. */
  stop(): void { this.over = true; this.child?.kill(); }
  /** One request straight to the function, as another person (or this test) would make it. One at a time, in order, a second apart. */
  ask(step: Step): Promise<Played> {
    const mine = this.turn.then(async () => {
      this.clock += 1000;
      this.child.stdin!.write(`${JSON.stringify({ now: new Date(this.clock).toISOString(), ...step })}\n`);
      const { value, done } = await this.lines.next();
      if (done) throw new Error('the stand-in server stopped');
      return JSON.parse(value) as Played;
    });
    this.turn = mine.catch(() => undefined);
    return mine;
  }
  /** Somebody else does this meanwhile. */
  async they(step: Step): Promise<any> { const r = await this.ask(step); expect(statusOf(r), `the colleague's own call: ${JSON.stringify(bodyOf(r))}`).toBe(200); return bodyOf(r); }
  /** Rows change behind the page's back. */
  async change(put: Partial<Record<'help_desk' | 'core_people', Row[]>>): Promise<void> { await this.ask({ put } as Step); }
  /** The rows of the help desk now. */
  async rows(): Promise<any[]> { return (await this.ask({} as Step)).rows!; }
  async head(id = 'q1'): Promise<any> { return headOf((await this.rows()).filter((r) => r.question_id === id)); }
  /** The next `times` calls like this one fail (a status, or no connection), or something happens just before they reach the server. */
  next(method: string, path: RegExp, how: Rule['how'], times = 1): void { this.rules.push({ method, path, how, times }); }
  mend(): void { this.rules = []; }
  /** Holds the next call like this one until it is let go. */
  hold(method: string, path: RegExp): { reached: Promise<void>; go: () => void } {
    let go!: () => void; let here!: () => void;
    const gate = new Promise<void>((r) => { go = r; });
    const reached = new Promise<void>((r) => { here = r; });
    this.next(method, path, async () => { here(); await gate; });
    return { reached, go };
  }
  posts(end = ''): Call[] { return this.calls.filter((c) => c.method !== 'GET' && c.path.endsWith(end)); }
  lists(): Call[] { return this.calls.filter((c) => c.method === 'GET' && c.path === '/hr/questions'); }
  async install(context: BrowserContext): Promise<void> { await context.route((u) => /\/v1\/help-desk\/(hr|settings|people)(\/|$)/.test(u.pathname), (r) => this.answer(r)); }

  private async answer(route: Route): Promise<void> {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const url = new URL(req.url());
    const path = decodeURIComponent(url.pathname.replace(/^.*\/v1\/help-desk/, ''));
    const method = req.method();
    const call: Call = { method, path, query: Object.fromEntries(url.searchParams), body: req.postData() ? JSON.parse(req.postData()!) : undefined, status: 0 };
    this.calls.push(call);
    const send = (status: number, body: string) => { call.status = status; return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'no-store', 'content-type': 'application/json' }, body }).catch(() => undefined); };
    if (!/^Bearer eyJ/.test(req.headers()['authorization'] ?? '')) return void (await send(401, '{"message":"Unauthorized"}'));
    const me = this.me;
    const rule = this.rules.find((x) => x.times > 0 && x.method === method && x.path.test(path));
    if (rule) {
      rule.times -= 1;
      if (rule.how === 'offline') return route.abort('internetdisconnected').catch(() => undefined);
      if (typeof rule.how === 'number') return void (await send(rule.how, '{"message":"Internal Server Error"}'));
      await rule.how();
    }
    const found = CALLS.map((c) => ({ c, m: c.fn === 'helpDeskHr' && c.method === method ? new RegExp(`^${c.path.replace('/v1/help-desk', '').replace(/\{(\w+)\}/g, '(?<$1>[^/]+)')}$`).exec(path) : null })).filter((x) => x.m).sort((a, b) => a.c.path.split('{').length - b.c.path.split('{').length)[0];
    if (!found) { this.strange.push(`${method} ${path}`); return void (await send(404, '{"message":"Not Found"}')); }
    if (this.over) return route.abort().catch(() => undefined);
    const event = { ...eventOf(found.c, me, { path: { ...found.m!.groups }, query: call.query }), body: req.postData() ?? undefined, queryStringParameters: call.query };
    const r = await this.ask({ fn: 'helpDeskHr', event, quiet: true }).catch((e: unknown) => { if (this.over) return null; throw e; });
    if (!r) return route.abort().catch(() => undefined);
    await send(r.threw ? 500 : (statusOf(r) as number), r.threw ? '{"message":"Internal Server Error"}' : r.value.body);
  }
}
/** A colleague (Lerato, in HR) replies first; or writes a note. */
export const colleague = (s: Server, words: string, version = 1): Promise<any> => s.they(reply(WHO.hr2, { version, words, request_id: 'colleague-01' }));
export const colleagueNote = (s: Server, words: string): Promise<any> => s.they(note(WHO.hr2, { words, request_id: 'colleague-02' }));

// ---------------------------------------------------------------- the test set-up
export const test = desk.extend<{ s: Server }>({
  s: async ({ w, page }, use) => {
    if (ON_DEV) return use(null as unknown as Server);
    const s = new Server();
    await s.install(w.page.context());
    const errors = watchErrors(page);
    await use(s);
    s.stop();
    if (test.info().status !== 'passed') return;
    expect(errors, 'nothing goes wrong in the page').toEqual([]);
    expect(s.strange, 'only calls the function has').toEqual([]);
  },
});
/** Signs somebody in and goes to an address inside the app, on Monday 11 January 2027, 09:14. */
export async function go(w: World, s: Server, path: string, rows: Row[], people: Row[] = [], as: Person = P.hr): Promise<void> {
  s.start(rows, people);
  w.desk.mode = { answers: true };
  await enter(w, as);
  await w.page.clock.setFixedTime(NOW);
  s.calls.length = 0;
  await hop(w.page, path);
  await expect(w.page).toHaveURL(path);
}
/** Goes to an address inside the running app, as Back does. */
export const hop = (page: Page, path: string): Promise<void> => page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate', { state: null })); }, path);

// ---------------------------------------------------------------- the page
export const main = (page: Page): Locator => page.locator('main');
export const h1 = (page: Page): Locator => page.locator('main h1');
export const words = (l: Locator, text: string | RegExp): Locator => l.getByText(text, { exact: true });
export const press = (l: Locator, name: string): Locator => l.getByRole('button', { name, exact: true });
export const link = (l: Locator, name: string): Locator => l.getByRole('link', { name, exact: true });
export const field = (l: Locator, label: string): Locator => l.getByRole('textbox', { name: label, exact: true });
export const list = (l: Locator, label: string): Locator => l.getByRole('combobox', { name: label, exact: true });
export const chosen = (l: Locator): Promise<string> => l.evaluate((e) => (e as HTMLSelectElement).selectedOptions[0]?.textContent?.trim() ?? '');
export const options = (l: Locator): Promise<string[]> => l.locator('option').evaluateAll((os) => os.map((o) => (o.textContent ?? '').trim()));
export const dialog = (page: Page, name: string): Locator => page.getByRole('dialog', { name, exact: true }).or(page.getByRole('alertdialog', { name, exact: true }));
export const tab = (page: Page, name: string): Locator => main(page).getByRole('tab', { name: new RegExp(`^${name}(\\s*[\\d,+]+)?$`) });
/** The card with this heading. */
export const card = (page: Page, name: string): Locator => main(page).locator('pp-card').filter({ has: page.getByRole('heading', { name, exact: true }) });
export const squeeze = (t: string): string => t.replace(/\s+/g, ' ').trim();
export const textOf = async (l: Locator): Promise<string> => squeeze(await l.innerText());
/** What a person reads in each row of the list, cell by cell. An avatar's letters are not words. */
export const table = (page: Page): Promise<string[][]> => main(page).locator('table tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll('td, th')].map((c) => {
  const copy = c.cloneNode(true) as HTMLElement;
  for (const x of copy.querySelectorAll('[aria-hidden="true"], svg')) x.remove();
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
})));
export const titles = async (page: Page): Promise<string[]> => (await table(page)).map((r) => r[0]!);
/** These stand in this part of the page, in this order. */
export const inOrder = (l: Locator, want: string[], what: string): Promise<void> => expect.poll(async () => {
  const all = await textOf(l);
  let i = 0;
  for (const w of want) { const n = all.indexOf(w, i); if (n < 0) return `no "${w}" after ${JSON.stringify(all.slice(0, i).slice(-60))} in: ${all}`; i = n + w.length; }
  return 'in order';
}, { message: what }).toBe('in order');
/** The question is on the screen. */
export const ready = (page: Page, title = 'Words of q1'): Promise<void> => expect(h1(page)).toHaveText(title);
/** The words are said with the field, and shown. */
export async function saysAt(l: Locator, control: Locator, text: string): Promise<void> {
  await expect(control).toHaveAccessibleDescription(new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  await expect(words(l, text).first()).toBeVisible();
}
/** Every typed value on the screen, and every word. */
export const onScreen = (page: Page): Promise<string> => page.evaluate(() => [document.body.innerText, ...[...document.querySelectorAll('input, textarea')].map((e) => (e as HTMLInputElement).value)].join('\n'));
/** The words are nowhere a later person or a log could read them: the address, the tab name, cookies, the browser's two stores and this entry of its history. */
export async function nowhere(page: Page, secret: string, when: string): Promise<void> {
  const seen = await page.evaluate(() => JSON.stringify([location.href, document.title, document.cookie, Object.entries(localStorage), Object.entries(sessionStorage), document.referrer, history.state]));
  const plain = decodeURIComponent(seen.replace(/%(?![0-9A-Fa-f]{2})/g, '%25').replaceAll('+', ' ')).toLowerCase();
  expect(plain.includes(secret.toLowerCase()), `${when}: "${secret}" in the address, the tab name or a store`).toBe(false);
}
/** Nothing off the side; the heading, every field and every button can be read and tapped. */
export async function fits(page: Page, part: Locator, what: string): Promise<void> {
  await still(page);
  expect(await sideways(page), `${what}: nothing off the side`).toBeLessThanOrEqual(0);
  const wide = page.viewportSize()!.width;
  // Text that a box cuts off or scrolls sideways, whatever the box. A table's frame is drawn a pixel or two outside its box.
  expect(await part.evaluate((m, max) => {
    const out: string[] = [];
    for (const e of [m, ...m.querySelectorAll<HTMLElement>('*')] as HTMLElement[]) {
      if (e.tagName === 'SELECT' || (max < 1000 && e.closest('thead, caption')) || e.closest('svg, [aria-hidden="true"], .pp-visually-hidden, .cdk-visually-hidden') || !e.checkVisibility?.()) continue;
      const r = e.getBoundingClientRect();
      if (r.width > 1 && (r.right > max + 1 || r.left < -1)) out.push(`${e.tagName}.${e.className}: ${Math.round(r.left)} to ${Math.round(r.right)}`);
      if (e.tagName !== 'INPUT' && !e.closest('[role="tablist"]') && e.clientWidth > 1 && e.scrollWidth > e.clientWidth + 3) out.push(`${e.tagName}.${e.className}: ${e.scrollWidth} in ${e.clientWidth}`);
    }
    return out.slice(0, 6);
  }, wide), `${what}: nothing is cut or scrolls sideways`).toEqual([]);
}
export async function tappable(page: Page, what: string): Promise<void> {
  await main(page).evaluate((m) => { for (let e: Element | null = m; e; e = e.parentElement) e.scrollTop = 0; });
  await inSight(page, h1(page), `${what}: the heading`);
  for (const b of await main(page).locator('button, a.pp-button, textarea').all()) if (await b.isVisible()) await inSight(page, b, `${what}: "${(await b.innerText()).trim() || (await b.getAttribute('aria-label')) || 'a field'}"`);
}
/** What fades or slides in has come to rest. */
export const still = (page: Page): Promise<unknown> => page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
/** Light and dark: every word can be read, and every field, button and group has a name. */
export async function readable(page: Page, part: string, what: string): Promise<void> {
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; }' }); // colours are measured once they stand
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    await still(page);
    const { violations } = await new AxeBuilder({ page }).include(part).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect.soft(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), `${what}, ${theme}`).toEqual([]);
  }
  await page.evaluate(() => document.documentElement.removeAttribute('data-theme'));
}
/** The part of the drawer or page with this label takes one of its choices: radio buttons or a list, whichever it is. */
export async function choose(l: Locator, label: string, option: string): Promise<void> {
  const radio = l.getByRole('radio', { name: option, exact: true });
  const select = list(l, label);
  await expect(radio.or(select).first(), `${label}: "${option}"`).toBeVisible();
  if (await radio.count()) await radio.check(); else await select.selectOption({ label: option });
}
/** What this part offers, in either form. */
export const offered = async (l: Locator, label: string): Promise<string[]> => ((await list(l, label).count()) ? options(list(l, label)) : l.getByRole('radio').evaluateAll((rs) => rs.map((r) => ((r as HTMLInputElement).labels?.[0]?.textContent ?? '').trim())));
export const isChosen = async (l: Locator, label: string, option: string): Promise<boolean> => ((await list(l, label).count()) ? (await chosen(list(l, label))) === option : l.getByRole('radio', { name: option, exact: true }).isChecked());
export { COMPANY, P };
