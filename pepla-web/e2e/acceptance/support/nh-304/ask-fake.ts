import type { BrowserContext, Route } from '@playwright/test';

/**
 * NH-304 (ASK-REC-01) · A stand-in for every Agent API call Ask Batsi makes, with two assistants, for the no-backend acceptance run.
 * Spec: onboarding-cards/specs/NH-304.md (rules 1 to 15, AC-1 to AC-15). Notes: ../../cards/nh-304.md.
 *
 * It is CHAT-14's chats fake (support/chat-14/chats-fake.ts) and CHAT-08's answer blocks, copied and widened, not edited (those files are
 * locked). It answers, on any host that is not the app:
 *
 *   GET    .../v1/chats?nextToken=           { chats: [{ chatId, title, updated, assistant? }], nextToken? }   newest first; `assistant:
 *                                             'recruitment'` on a chat the Recruitment assistant started, nothing on an onboarding chat
 *                                             (NH-303 rule 13, shared/ask-batsi-chats.mjs :127, :138)
 *   GET    .../v1/chats/<id>                 { chatId, title, created, updated, messages }   NO `assistant` (finding F-2: getChat, :190)
 *   DELETE .../v1/chats/<id>, .../v1/chats   as CHAT-14
 *   POST   .../agent/v1/ai-chat              the onboarding assistant (nalekoAiChat)
 *   POST   .../agent/v1/talentflow/chat      the Recruitment assistant (talentFlowAiChat, NH-303)
 *   GET    .../agent/v1/actions/pending      { actions: [], count: 0 }
 *
 * Each assistant answers 404 for a chat that is not its own (NH-303 rule 13; index.mjs :595-600), and a question with no chat id makes a
 * new chat of its own kind. The Recruitment assistant answers 403 "You don't have access to Ask Batsi." to anyone who is not HR with the
 * Recruitment tick (index.mjs :505, :522), as the real one does; it reads who that is from the ID token's groups only.
 *
 * Every call needs `Authorization: Bearer <JWT>` (401 otherwise) and is recorded. Whose chats are served is decided from the token's
 * e-mail alone. Anything a call may not carry (another header, a query, a body key the route does not take, a company, a person) is
 * written to `violations`; the fixture fails the test when it is not empty. Fake answers only: nothing here calls Bedrock or any AI.
 */

export type Assistant = 'recruitment' | 'onboarding';
export type StoredMessage = { role: 'person' | 'batsi'; text: string; at: string };
export type StoredChat = { chatId: string; title: string; created: string; updated: string; messages: StoredMessage[]; assistant?: 'recruitment' };
export type Block = { kind: string; [k: string]: unknown };
export type Reply = { message: string; blocks?: Block[] };

/** How one question route answers. `ok` is the normal answer; the others are the refusals the card names. */
export type AskMode = 'ok' | 'forbidden' | 'limit' | 'failed' | 'notfound';
export type RouteName = 'list' | 'list-next' | 'open' | 'delete-one' | 'delete-all' | 'onboarding' | 'recruitment' | 'pending';

export type Call = {
  seq: number;
  route: RouteName;
  method: string;
  path: string;
  url: URL;
  email: string | null;
  groups: string[];
  body: any;
  chatId?: string;
};

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, x-api-key',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
};
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;
/** Headers a browser call may carry. Anything else is a header the app made up. */
const PLAIN_HEADER = /^(authorization|content-type|accept|accept-encoding|accept-language|user-agent|origin|referer|content-length|cache-control|pragma|priority|connection|host|dnt|sec-[a-z-]+|access-control-[a-z-]+)$/;

export const CHATS_PATH = /\/v1\/chats(\/[^/]+)?$/;
export const ASK_PATH = /\/agent\/v1\/(ai-chat|talentflow\/chat|actions\/pending)$/;
export const ONBOARDING_ROUTE = '/agent/v1/ai-chat';
export const RECRUITMENT_ROUTE = '/agent/v1/talentflow/chat';

/** A chat id the real API would accept: 26 upper-case letters and digits. */
export const chatId = (n: number): string => `01K${String(n).padStart(23, '0')}`;

export function chat(n: number, title: string, updated: string | Date, o: { assistant?: Assistant; messages?: StoredMessage[] } = {}): StoredChat {
  const u = typeof updated === 'string' ? updated : updated.toISOString();
  return {
    chatId: chatId(n),
    title,
    created: u,
    updated: u,
    messages: o.messages ?? [{ role: 'person', text: title, at: u }, { role: 'batsi', text: `Answer to: ${title}`, at: u }],
    ...(o.assistant === 'recruitment' ? { assistant: 'recruitment' as const } : {}),
  };
}

const RECRUITER_GROUPS = ['hr_staff', 'perm-recruitment'];

export class AskFake {
  readonly calls: Call[] = [];
  readonly violations: string[] = [];
  /** Ask Batsi switched on for the company. Off: the list, opening a chat and both question routes answer 403. */
  on = true;
  /** How each question route answers when nothing is queued. */
  readonly mode: Record<Assistant, AskMode> = { onboarding: 'ok', recruitment: 'ok' };
  private readonly queued: Record<Assistant, AskMode[]> = { onboarding: [], recruitment: [] };
  /** Seconds the hourly-limit answer says are left. */
  retryAfter = 120;
  pageSize = 50;
  now: () => Date = () => new Date();
  /** How each assistant answers a question. Tests replace it. */
  reply: (question: string, assistant: Assistant) => Reply = (q, a) => ({ message: `${a === 'recruitment' ? 'Recruitment' : 'Onboarding'} answer to: ${q}` });
  private readonly stores = new Map<string, StoredChat[]>();
  private seq = 0;
  private created = 0;
  private readonly holds: Array<{ route: RouteName; waiters: Array<() => void> }> = [];

  constructor(private readonly appOrigin: string) {}

  // ---------------------------------------------------------------- what tests read and set

  seed(email: string, chats: StoredChat[]): void { this.stores.set(email.toLowerCase(), chats.map((c) => ({ ...c, messages: [...c.messages] }))); }
  stored(email: string): StoredChat[] { return [...(this.stores.get(email.toLowerCase()) ?? [])].sort(newestFirst); }
  /** The chat is deleted from behind the page (another tab). */
  deleteBehind(email: string, id: string): void { this.stores.set(email.toLowerCase(), (this.stores.get(email.toLowerCase()) ?? []).filter((c) => c.chatId !== id)); }
  /** The next answers of one question route, used one by one before `mode`. */
  script(assistant: Assistant, ...modes: AskMode[]): void { this.queued[assistant].push(...modes); }
  of(route: RouteName, method?: string): Call[] { return this.calls.filter((c) => c.route === route && (!method || c.method === method)); }
  /** Every question, either route, in order. */
  asks(): Call[] { return this.calls.filter((c) => c.route === 'onboarding' || c.route === 'recruitment'); }
  /** Every call to a chat route or a question route (the waiting count is not one: it belongs to the top bar). */
  chatCalls(): Call[] { return this.calls.filter((c) => c.route !== 'pending'); }
  hold(route: RouteName): void { this.holds.push({ route, waiters: [] }); }
  release(route?: RouteName): void {
    for (const h of this.holds.splice(0)) { if (!route || h.route === route) for (const go of h.waiters) go(); else this.holds.push(h); }
  }

  async install(context: BrowserContext): Promise<void> {
    await context.route((url) => (CHATS_PATH.test(url.pathname) || ASK_PATH.test(url.pathname)) && url.origin !== this.appOrigin, (route) => this.handle(route));
  }

  // ---------------------------------------------------------------- the routes

  private async handle(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    let body: any = null;
    const raw = request.postData();
    try { body = raw ? JSON.parse(raw) : null; } catch { body = '<<not json>>'; }
    const auth = request.headers()['authorization'] ?? null;
    const claims = claimsOf(auth);
    const email = typeof claims?.['email'] === 'string' ? (claims['email'] as string).toLowerCase() : null;
    const groups = Array.isArray(claims?.['cognito:groups']) ? (claims!['cognito:groups'] as string[]) : [];
    const name = routeOf(request.method(), url);
    const pathId = /\/v1\/chats\/([^/]+)$/.exec(url.pathname)?.[1];
    const call: Call = { seq: ++this.seq, route: name, method: request.method(), path: url.pathname, url, email, groups, body, ...(pathId ? { chatId: decodeURIComponent(pathId) } : {}) };
    if ((name === 'onboarding' || name === 'recruitment') && body && typeof body.chatId === 'string') call.chatId = body.chatId;
    this.calls.push(call);
    this.check(call, request.headers());
    if (!auth || !JWT.test(auth) || !email) return json(route, 401, { message: 'Unauthorized' });

    const held = this.holds.find((h) => h.route === name);
    if (held) await new Promise<void>((go) => held.waiters.push(go));

    if (name === 'pending') return json(route, 200, { actions: [], count: 0 });
    const mine = this.stores.get(email) ?? [];

    if (name === 'delete-all') { this.stores.set(email, []); return json(route, 200, { deleted: true }); }
    if (name === 'delete-one') {
      if (!mine.some((c) => c.chatId === call.chatId)) return json(route, 404, { error: 'Not found' });
      this.stores.set(email, mine.filter((c) => c.chatId !== call.chatId));
      return json(route, 200, { deleted: true });
    }

    if (name === 'list' || name === 'list-next') {
      if (!this.on) return json(route, 403, { error: 'Forbidden' });
      const all = [...mine].sort(newestFirst);
      const token = url.searchParams.get('nextToken');
      const from = token === null ? 0 : Number(/^p(\d+)$/.exec(token)?.[1] ?? NaN);
      if (!Number.isInteger(from)) return json(route, 400, { error: 'Bad request' });
      const page = all.slice(from, from + this.pageSize);
      const more = from + this.pageSize < all.length;
      return json(route, 200, {
        chats: page.map((c) => ({ chatId: c.chatId, title: c.title, updated: c.updated, ...(c.assistant ? { assistant: c.assistant } : {}) })),
        ...(more ? { nextToken: `p${from + this.pageSize}` } : {}),
      });
    }
    if (name === 'open') {
      if (!this.on) return json(route, 403, { error: 'Forbidden' });
      const found = mine.find((c) => c.chatId === call.chatId);
      if (!found) return json(route, 404, { error: 'Not found' });
      const { assistant: _mark, ...withoutMark } = found;
      return json(route, 200, withoutMark);
    }

    // ---- a question, to one of the two assistants
    const assistant: Assistant = name === 'recruitment' ? 'recruitment' : 'onboarding';
    if (assistant === 'recruitment' && !RECRUITER_GROUPS.every((g) => groups.includes(g))) return json(route, 403, { error: "You don't have access to Ask Batsi." });
    if (!this.on) return json(route, 403, { error: 'Forbidden' });
    const mode = this.queued[assistant].shift() ?? this.mode[assistant];
    if (mode === 'forbidden') return json(route, 403, { error: 'Forbidden' });
    if (mode === 'failed') return json(route, 500, { error: 'Something went wrong', detail: 'upstream said: internal failure 0xDEAD' });
    if (mode === 'limit') return route.fulfill({ status: 429, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ error: 'Rate limit exceeded. Please try again later.', retryAfter: this.retryAfter }) });
    const question = String(body?.message ?? '');
    const at = this.now().toISOString();
    let target: StoredChat | undefined;
    if (typeof body?.chatId === 'string') {
      target = mine.find((c) => c.chatId === body.chatId && (c.assistant ?? 'onboarding') === assistant);
      if (!target || mode === 'notfound') return json(route, 404, { error: 'Not found' });
    }
    const r = this.reply(question, assistant);
    if (!target) {
      this.created++;
      target = { chatId: `01NEW${assistant === 'recruitment' ? 'R' : 'O'}${String(this.created).padStart(20, '0')}`, title: `Saved chat ${this.created}`, created: at, updated: at, messages: [], ...(assistant === 'recruitment' ? { assistant: 'recruitment' as const } : {}) };
      this.stores.set(email, [target, ...mine]);
    }
    target.messages.push({ role: 'person', text: question, at }, { role: 'batsi', text: r.message, at });
    target.updated = at;
    return json(route, 200, {
      message: r.message,
      chatId: target.chatId,
      structuredData: {},
      ...(r.blocks ? { blocks: r.blocks } : {}),
      status: 'COMPLETE',
    });
  }

  /** What a call may carry. The question bodies are checked exactly per route (rule 4). */
  private check(c: Call, headers: Record<string, string>): void {
    const where = `${c.method} ${c.path}`;
    for (const h of Object.keys(headers)) if (!PLAIN_HEADER.test(h)) this.violations.push(`${where}: a header the app made up: ${h}`);
    const keys = [...c.url.searchParams.keys()];
    if (c.route === 'list' || c.route === 'list-next') { for (const k of keys) if (k !== 'nextToken') this.violations.push(`${where}: a query other than nextToken: ${k}`); }
    else if (keys.length) this.violations.push(`${where}: a query: ${keys.join(',')}`);
    if (c.route !== 'onboarding' && c.route !== 'recruitment') {
      if (c.body !== null) this.violations.push(`${where}: a body on a call that takes none`);
      return;
    }
    if (!c.body || typeof c.body !== 'object' || Array.isArray(c.body)) { this.violations.push(`${where}: the question body is not a JSON object`); return; }
    for (const k of Object.keys(c.body)) if (!['message', 'chatId', 'screenContext'].includes(k)) this.violations.push(`${where}: a body key the question does not take: ${k}`);
    if (typeof c.body.message !== 'string') this.violations.push(`${where}: no message`);
    if ('chatId' in c.body && typeof c.body.chatId !== 'string') this.violations.push(`${where}: a chatId that is not a string`);
    const sc = c.body.screenContext;
    if (!sc || typeof sc !== 'object') { this.violations.push(`${where}: no screenContext`); return; }
    const allowed = c.route === 'recruitment' ? ['view'] : ['view', 'employeeId'];
    for (const k of Object.keys(sc)) if (!allowed.includes(k)) this.violations.push(`${where}: a screenContext key the route does not take: ${k}`);
    const views = c.route === 'recruitment' ? ['recruitment'] : ['today', 'person', 'documents'];
    if (!views.includes(sc.view)) this.violations.push(`${where}: a screenContext view the route does not take: ${String(sc.view)}`);
  }
}

const newestFirst = (a: StoredChat, b: StoredChat): number => (a.updated === b.updated ? (a.chatId < b.chatId ? 1 : -1) : a.updated < b.updated ? 1 : -1);

function routeOf(method: string, url: URL): RouteName {
  if (/\/agent\/v1\/actions\/pending$/.test(url.pathname)) return 'pending';
  if (/\/agent\/v1\/talentflow\/chat$/.test(url.pathname)) return 'recruitment';
  if (/\/agent\/v1\/ai-chat$/.test(url.pathname)) return 'onboarding';
  const withId = /\/v1\/chats\/[^/]+$/.test(url.pathname);
  if (method === 'DELETE') return withId ? 'delete-one' : 'delete-all';
  if (withId) return 'open';
  return url.searchParams.has('nextToken') ? 'list-next' : 'list';
}

function claimsOf(authorization: string | null): Record<string, unknown> | null {
  if (!authorization || !JWT.test(authorization)) return null;
  try { return JSON.parse(Buffer.from(authorization.split('.')[1]!, 'base64url').toString('utf8')); } catch { return null; }
}

function json(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
}
