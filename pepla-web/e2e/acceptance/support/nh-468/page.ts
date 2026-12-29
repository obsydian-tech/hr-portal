import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server as Http, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createInterface } from 'node:readline';
import type { BrowserContext, Locator, Page, Route } from '@playwright/test';
import { ON_DEV, expect } from '../fixtures';
import { REPO } from '../infra-harness';
import { sideways } from '../nh-380-page/team';
import { CALLS } from '../nh-458/calls';
import { eventOf, type Caller, type Row } from '../nh-458/world';
import { P, enter, test as desk, type Person, type World } from '../nh-459/world';
import { FOLK, hop, main } from '../nh-466/page';
import { REGISTER, WHO, bodyOf, statusOf, story, type Played, type Step } from '../nh-466/world';
import { watchErrors } from '../rec-ui/harness';
import { A, JPG, NOW, PDF, PLAY, PNG, keyOf } from './world';

/**
 * NH-468 (HD-11) · files on questions: the server and the store behind the pages (nh-468-page.spec.ts).
 *
 * Both the employee's and HR's pages talk to the REAL helpDeskMe and helpDeskHr of this tree, in one Node process beside the browser on the stand-in AWS (as NH-466's page
 * tests do). A file goes to a small real store on this computer, so a test sees the very bytes that left the page, and sees a file being stopped half-way. Only the check of
 * a file is answered here (nh-468-photo.spec.ts proves the real one): ready, or what the test says. Every person, word and file is invented; nothing calls AWS or any AI.
 */

// ---------------------------------------------------------------- the words: the spec's sections 6.1 to 6.5 and 10
export const W = {
  add: 'Add a file', hint: 'PDF, Word or a photo', choose: 'Choose file', ready: 'Ready to send', attached: 'Attached', fromHr: 'From HR', from: (first: string) => `From ${first}`, open: 'Open the file', noTab: 'If no new tab opened, use this link.',
  notOpened: 'The document could not be opened. Try again.', again: 'Try again', password: 'We refuse files with a password.', refused: (name: string) => `${name} couldn't be accepted. Save it as a new PDF and upload it again.`,
  big: (mb: string) => `This file is ${mb} MB. Choose a file up to 10 MB.`, failed: 'The file could not be uploaded. Try again.', required: 'This is required',
  notSent: 'This could not be sent. Your changes are still here. Try again.', changed: 'This page has changed. Check it and send it again.', wrong: 'Something went wrong',
  /** The words Iggie has not seen yet. They stand here only, so a later change is one line. */
  W1: "This file can't be used. Use a PDF, Word, JPG or PNG up to 10 MB.", W2: 'This picture could not be read. Choose another file.', W3: 'You can add up to 5 files.',
} as const;
export const [NEW, MINE, HRS] = ['/ask-hr/new', '/ask-hr/questions', '/help-desk/questions'] as const;

// ---------------------------------------------------------------- the server and the store
export type Call = { method: string; path: string; body: any; status: number };
type Answer = { status: number; body: unknown };
type Rule = { method: string; path: RegExp; how: number | Answer | (() => Promise<void> | void); times: number };
export type Sent = { id: string; name: string; type: string; bytes: Buffer; signedIn: boolean; stopped: boolean };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization, content-type', 'access-control-allow-methods': 'GET, PUT, POST, DELETE, OPTIONS' };
const MINE_ONLY = /\/v1\/help-desk\/(hr|settings|people|questions|ask-form|uploads)(\/|$)/;

export class Desk {
  readonly calls: Call[] = [];
  /** Calls to an address the functions do not have, and a check of a file that never came. */
  readonly strange: string[] = [];
  /** What reached the store, in order. */
  readonly sent: Sent[] = [];
  /** The steps of the files, in order: "link a.pdf", "file a.pdf", "check a.pdf". */
  readonly trail: string[] = [];
  /** The files that were opened in a tab. */
  readonly opened: string[] = [];
  me: Caller = WHO.hr;
  private child!: ChildProcess;
  private lines!: AsyncIterator<string>;
  private turn: Promise<unknown> = Promise.resolve();
  private rules: Rule[] = [];
  private codes: [RegExp, string][] = [];
  private names = new Map<string, string>();
  private store!: Http;
  private over = false;
  private clock = Date.parse(NOW);

  async start(rows: Row[], people: Row[] = []): Promise<void> {
    this.child = spawn(process.execPath, ['--no-warnings', '--import', REGISTER, PLAY, '--live'], { cwd: REPO, stdio: ['pipe', 'pipe', 'inherit'] });
    this.lines = createInterface({ input: this.child.stdout! })[Symbol.asyncIterator]();
    this.child.stdin!.on('error', () => undefined);
    this.child.stdin!.write(`${JSON.stringify(story(rows, [...FOLK, ...people]))}\n`);
    this.store = createServer((req, res) => {
      if (req.method === 'OPTIONS') return void res.writeHead(204, CORS).end();
      const id = decodeURIComponent(new URL(req.url!, 'http://x').pathname).split('/').at(-1)!;
      const one: Sent = { id, name: this.names.get(id) ?? '?', type: req.headers['content-type'] ?? '', bytes: Buffer.alloc(0), signedIn: 'authorization' in req.headers, stopped: false };
      this.sent.push(one); this.trail.push(`file ${one.name}`);
      const parts: Buffer[] = [];
      req.on('data', (d: Buffer) => { parts.push(d); });
      res.on('close', () => { if (!res.writableEnded) one.stopped = true; });
      req.on('error', () => undefined);
      req.on('end', () => { one.bytes = Buffer.concat(parts); void this.keep(res); });
    });
    await new Promise<void>((ok) => { this.store.listen(0, '127.0.0.1', ok); });
  }
  private async keep(res: ServerResponse): Promise<void> {
    const rule = this.rule('PUT', '/store');
    if (typeof rule?.how === 'function') await rule.how();
    if (!res.destroyed) res.writeHead(typeof rule?.how === 'number' ? rule.how : 200, CORS).end();
  }
  stop(): void { this.over = true; this.child?.kill(); this.store?.closeAllConnections(); this.store?.close(); }

  /** One request straight to the function, as another person would make it. One at a time, in order, a second apart. */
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
  async change(put: Partial<Record<'help_desk' | 'core_people', Row[]>>): Promise<void> { await this.ask({ put } as Step); }
  async rows(): Promise<any[]> { return (await this.ask({} as Step)).rows!; }

  /** The next `times` calls like this one get this answer, or something happens just before they reach the server. The store is PUT /store. */
  next(method: string, path: RegExp, how: Rule['how'], times = 1): void { this.rules.push({ method, path, how, times }); }
  /** Files whose name is like this are refused by the check. */
  refuse(name: RegExp, code: string): void { this.codes.push([name, code]); }
  hold(method: string, path: RegExp): { reached: Promise<void>; go: () => void } {
    let go!: () => void; let here!: () => void;
    const gate = new Promise<void>((r) => { go = r; });
    const reached = new Promise<void>((r) => { here = r; });
    this.next(method, path, async () => { here(); await gate; });
    return { reached, go };
  }
  private rule(method: string, path: string): Rule | undefined { const r = this.rules.find((x) => x.times > 0 && x.method === method && x.path.test(path)); if (r) r.times -= 1; return r; }
  /** Calls that send a message, not those of a file. */
  posts(end: RegExp): Call[] { return this.calls.filter((c) => c.method === 'POST' && end.test(c.path)); }
  /** Every call about files that are being added. */
  uploads(): Call[] { return this.calls.filter((c) => c.path.includes('/uploads')); }
  /** The upload ids of these files, as the server gave them. */
  ids(...names: string[]): string[] { return names.map((n) => [...this.names].filter(([, x]) => x === n).at(-1)?.[0] ?? `no upload of ${n}`); }

  async install(context: BrowserContext): Promise<void> {
    await context.route((u) => MINE_ONLY.test(u.pathname), (r) => this.answer(r));
    await context.route((u) => u.hostname === 'files.test', (r) => { this.opened.push(r.request().url()); return r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>file</title><p>The file itself</p>' }); });
  }
  private async answer(route: Route): Promise<void> {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const url = new URL(req.url());
    const path = decodeURIComponent(url.pathname.replace(/^.*\/v1\/help-desk/, ''));
    const method = req.method();
    const call: Call = { method, path, body: req.postData() ? JSON.parse(req.postData()!) : undefined, status: 0 };
    this.calls.push(call);
    const send = (status: number, body: string) => { call.status = status; return route.fulfill({ status, headers: { ...CORS, 'cache-control': 'no-store', 'content-type': 'application/json' }, body }).catch(() => undefined); };
    if (!/^Bearer eyJ/.test(req.headers()['authorization'] ?? '')) return void (await send(401, '{"message":"Unauthorized"}'));
    const me = this.me;
    const checked = /^\/uploads\/([^/]+)\/check$/.exec(path)?.[1];
    if (checked) this.trail.push(`check ${this.names.get(checked) ?? checked}`); else if (/\/uploads$/.test(path)) this.trail.push(`link ${call.body?.name}`);
    const rule = this.rule(method, path);
    if (typeof rule?.how === 'number') return void (await send(rule.how, '{"message":"Internal Server Error"}'));
    if (typeof rule?.how === 'function') await rule.how();
    else if (rule) return void (await send(rule.how.status, JSON.stringify(rule.how.body)));
    if (this.over) return route.abort().catch(() => undefined);
    if (checked) return void (await send(200, JSON.stringify(await this.check(checked))));
    const found = CALLS.map((c) => ({ c, m: c.fn !== 'helpDeskReader' && c.method === method ? new RegExp(`^(/v1/help-desk)?${c.path.replace('/v1/help-desk', '').replace(/\{(\w+)\}/g, '(?<$1>[^/]+)')}$`).exec(path) : null })).filter((x) => x.m).sort((x, y) => x.c.path.split('{').length - y.c.path.split('{').length)[0];
    if (!found) { this.strange.push(`${method} ${path}`); return void (await send(404, '{"message":"Not Found"}')); }
    const query = Object.fromEntries(url.searchParams);
    const event = { ...eventOf(found.c, me, { path: { ...found.m!.groups }, query }), body: req.postData() ?? undefined, queryStringParameters: query };
    const r = await this.ask({ fn: found.c.fn as 'helpDeskMe' | 'helpDeskHr', event, quiet: true }).catch((e: unknown) => { if (this.over) return null; throw e; });
    if (!r) return route.abort().catch(() => undefined);
    let body = r.threw ? '{"message":"Internal Server Error"}' : (r.value.body as string);
    if (/\/uploads$/.test(path) && !r.threw && statusOf(r) !== 400) {
      const made = JSON.parse(body) as { upload_id?: string; url?: string };
      if (made.upload_id) this.names.set(made.upload_id, call.body.name);
      body = body.replace('https://files.test/', `http://127.0.0.1:${(this.store.address() as AddressInfo).port}/`);
    }
    await send(r.threw ? 500 : (statusOf(r) as number), body);
  }
  /** What the check says, and writes on the upload's row: ready, or refused as the test asked. A photo is kept as a JPG. */
  private async check(id: string): Promise<unknown> {
    const row = (await this.rows()).find((r) => r.upload_id === id && r.sk === `UP#${id}`);
    const came = this.sent.find((x) => x.id === id);
    if (!row || !came) { this.strange.push(`a check of ${id}, ${row ? 'whose file never came' : 'which nobody started'}`); return { state: 'REFUSED', code: 'BROKEN' }; }
    const code = this.codes.find(([n]) => n.test(row.name))?.[1];
    const photo = [JPG, PNG].includes(row.type);
    const file = { name: photo ? row.name.replace(/\.png$/i, '.jpg') : row.name, type: photo ? JPG : row.type, size: came.bytes.length, ...(row.type === PDF ? { pages: 1 } : {}) };
    await this.change({ help_desk: [{ ...row, state: code ? 'REFUSED' : 'READY', ...(code ? { code } : { file: { file_id: `fil_${id}`, ...file, key: keyOf(id, A) } }) }] });
    return code ? { state: 'REFUSED', code } : { state: 'READY', file };
  }
}

// ---------------------------------------------------------------- the test set-up
export const test = desk.extend<{ s: Desk }>({
  s: async ({ w, page }, use) => {
    if (ON_DEV) return use(null as unknown as Desk);
    const s = new Desk();
    await s.install(w.page.context());
    const errors = watchErrors(page);
    const said: string[] = [];
    page.on('console', (m) => { said.push(m.text()); });
    await use(s);
    s.stop();
    if (test.info().status !== 'passed') return;
    expect(errors, 'nothing goes wrong in the page').toEqual([]);
    expect(s.strange, 'only calls the functions have, and only files that came are checked').toEqual([]);
    expect(said.filter((t) => t.includes(MARK)), 'no file name in the browser\'s log').toEqual([]);
    expect(s.sent.filter((x) => x.signedIn).map((x) => x.name), 'the sign-in never goes to the store').toEqual([]);
  },
});
/** The word in every file name of these tests: never in an address, a store or a log. */
export const MARK = 'Zebra9';
/** Signs Sipho or Nandi in and goes to an address inside the app, on Monday 11 January 2027, 09:14. */
export async function go(w: World, s: Desk, path: string, rows: Row[] = [], who: 'employee' | 'hr' = path.startsWith('/ask-hr') ? 'employee' : 'hr', people: Row[] = []): Promise<void> {
  await s.start(rows, people);
  s.me = who === 'hr' ? WHO.hr : WHO.sipho;
  w.desk.mode = who === 'hr' ? { answers: true } : 'open-200';
  const person: Person = P[who];
  await enter(w, person);
  await w.page.clock.setFixedTime(NOW);
  s.calls.length = 0;
  await hop(w.page, path);
  await expect(w.page).toHaveURL(path);
}

// ---------------------------------------------------------------- files to pick, and the part that takes them
export type Picked = { name: string; mimeType: string; buffer: Buffer };
const KINDS: Record<string, string> = { pdf: PDF, docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', jpg: JPG, jpeg: JPG, png: PNG };
/** A file as a person picks it. What is in a PDF or a Word file is not looked at on the page. */
export const file = (name: string, bytes: Buffer | number = 122_880, type?: string): Picked => ({ name, mimeType: type ?? KINDS[name.split('.').at(-1)!.toLowerCase()] ?? '', buffer: typeof bytes === 'number' ? Buffer.alloc(bytes, `bytes of ${name}. `) : bytes });
export const picker = (page: Page): Locator => main(page).locator('pp-file-upload input[type="file"]');
/** One file on the page, by its name. */
export const row = (page: Page, name: string | RegExp): Locator => main(page).locator('pp-file').filter({ has: page.getByText(name, { exact: true }) });
/** What each file on the page says: its name, then the rest. */
export const files = (page: Page, part: Locator = main(page)): Promise<string[]> => part.locator('pp-file').evaluateAll((all) => all.map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ').trim()));
export const isReady = (page: Page, name: string | RegExp): Promise<void> => expect(row(page, name), `${String(name)}: ready`).toContainText(W.ready);
export const remove = (page: Page, name: string): Locator => row(page, name).getByRole('button', { name: `Remove ${name}`, exact: true });
/** The focus stands on this file, or on something in it. */
export const focused = (page: Page, name: string): Promise<void> => expect.poll(() => row(page, name).evaluate((e) => e.contains(document.activeElement)), { message: `the focus goes to ${name}` }).toBe(true);
/** Nothing more happens for a moment. */
export const settle = (page: Page): Promise<void> => page.waitForTimeout(400);
/** The steps of files that go one after the other. */
export const oneByOne = (...names: string[]): string[] => names.flatMap((n) => [`link ${n}`, `file ${n}`, `check ${n}`]);
/** File names are nowhere a later person or a log could read them. */
export async function nowhere(page: Page, secret: string, when: string): Promise<void> {
  const seen = await page.evaluate(async () => {
    const boxes: unknown[] = [];
    for (const d of await indexedDB.databases()) boxes.push(d.name);
    for (const c of await caches.keys()) for (const r of await (await caches.open(c)).keys()) boxes.push(r.url);
    return JSON.stringify([location.href, document.title, document.cookie, Object.entries(localStorage), Object.entries(sessionStorage), document.referrer, history.state, boxes]);
  });
  expect(decodeURIComponent(seen.replace(/%(?![0-9A-Fa-f]{2})/g, '%25')).toLowerCase().includes(secret.toLowerCase()), `${when}: "${secret}" in the address, the tab name, the history or a store`).toBe(false);
}
/** Nothing off the side, and no word cut off: every word on the page lies inside the screen and inside every box that hides what does not fit. A finger's room around a small button is not a word. */
export async function fits(page: Page, what: string): Promise<void> {
  expect(await sideways(page), `${what}: nothing off the side`).toBeLessThanOrEqual(0);
  expect(await main(page).evaluate((m) => {
    const out: string[] = []; const walk = document.createTreeWalker(m, NodeFilter.SHOW_TEXT); const range = document.createRange();
    while (walk.nextNode()) {
      const e = walk.currentNode.parentElement!;
      if (!walk.currentNode.textContent!.trim() || !e.checkVisibility() || e.closest('option, svg, [aria-hidden="true"], .pp-visually-hidden, .cdk-visually-hidden')) continue;
      range.selectNodeContents(walk.currentNode);
      const r = range.getBoundingClientRect(); const say = `"${walk.currentNode.textContent!.trim().slice(0, 30)}" ${Math.round(r.left)} to ${Math.round(r.right)}`;
      if (r.width < 1) { out.push(`${say}: nothing to see`); continue; }
      if (r.left < -1 || r.right > innerWidth + 1) out.push(`${say} of ${innerWidth}`);
      for (let b: HTMLElement | null = e; b && b !== document.body; b = b.parentElement) { const box = b.getBoundingClientRect(); if (getComputedStyle(b).overflowX !== 'visible' && (r.right > box.right + 1 || r.left < box.left - 1)) out.push(`${say} in ${b.className || b.tagName} ${Math.round(box.left)} to ${Math.round(box.right)}`); }
    }
    return out.slice(0, 6);
  }), `${what}: no word is cut`).toEqual([]);
}
