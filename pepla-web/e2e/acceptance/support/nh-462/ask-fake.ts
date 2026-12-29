import type { BrowserContext, Route } from '@playwright/test';

/**
 * NH-462: a stand-in in the browser for the employee's four calls, for the page tests. It answers as spec section 4 fixes them (nh-462.spec.ts proves
 * the real server does the same). Every call is written down with who made it. A call can fail, or wait until the test lets it go. It answers by what
 * the test put in `desk` (or in `per`, for one person) and works nothing out itself. No AWS, no AI. Every company, person and word is invented.
 */
export type Name = 'home' | 'search' | 'topic' | 'open' | 'helped';
export type Topic = { id: string; name: string };
export type Row = { id: string; kind: string; title: string; text: string; url?: string; confirmed_at: string | null; confirmed_by_name: string | null };
export type One = { id: string; kind: string; title: string; words?: string; summary?: string; url?: string; topic: Topic | null; confirmed_at: string | null; confirmed_by_name: string | null };
export type Desk = {
  welcome: string; topics: Topic[]; often: { id: string; title: string }[];
  /** By the words of the call, exactly; anything else finds nothing. */
  finds: Record<string, Row[]>;
  /** By topic id; a topic that is not here answers topic: null. */
  inTopic: Record<string, Row[]>;
  answers: One[];
};
export type Seen = { name: Name; path: string; q: string | null; topic: string | null; id: string | null; email: string | null; status: number | 'offline'; at: number };
export type Trouble = 'error' | 'offline' | 'refused';

export const PRIVATE: Topic = { id: 'private', name: 'Something private' };
/** The ones with a drawn icon, then the company's own. */
export const TOPICS: Topic[] = [
  { id: 'leave', name: 'Leave and sick days' }, { id: 'pay', name: 'Pay and payslips' }, { id: 'letters', name: 'Letters and certificates' }, { id: 'details', name: 'My details' }, { id: 'hours', name: 'Hours and shifts' },
  { id: 't-1', name: 'Bakery floor' }, { id: 'training', name: 'Training' }, { id: 'safety', name: 'Safety' }, { id: 'tax', name: 'Tax' }, { id: 't-2', name: 'Night transport' }, { id: 'other', name: 'Something else' }, PRIVATE,
];
export const WELCOME = 'Ask the bakery office anything.';
export const row = (id: string, more: Partial<Row> = {}): Row => ({ id, kind: 'question', title: `Answer ${id}`, text: `Text of ${id}`, confirmed_at: '2027-01-04T08:00:00.000Z', confirmed_by_name: 'Lerato Mokoena', ...more });
export const one = (id: string, more: Partial<One> = {}): One => ({ id, kind: 'question', title: `Answer ${id}`, words: `Words of ${id}`, topic: TOPICS[0]!, confirmed_at: '2027-01-04T08:00:00.000Z', confirmed_by_name: 'Lerato Mokoena', ...more });
export const emptyDesk = (): Desk => ({ welcome: WELCOME, topics: [...TOPICS], often: [], finds: {}, inTopic: Object.fromEntries(TOPICS.filter((t) => t !== PRIVATE).map((t) => [t.id, []])), answers: [] });

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
function emailOf(authorization: string | undefined): string | null {
  const m = /^Bearer eyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]*$/.exec(authorization ?? '');
  try { return m ? String(JSON.parse(Buffer.from(m[1]!, 'base64url').toString('utf8')).email) : null; } catch { return null; }
}

export class AskFake {
  desk: Desk = emptyDesk();
  /** What one person's company holds instead, by email. */
  readonly per = new Map<string, Desk>();
  readonly calls: Seen[] = [];
  private troubles: { name: Name; what: Trouble; times: number }[] = [];
  private waits: ((s: Seen) => boolean)[] = [];
  private held: { seen: Seen; go: () => void }[] = [];

  /** The next `times` calls of this kind go wrong. */
  trouble(name: Name, what: Trouble = 'error', times = 1): void { this.troubles.push({ name, what, times }); }
  /** Calls like this wait (their answer is settled first) until letGo(). */
  hold(like: (s: Seen) => boolean): void { this.waits.push(like); }
  /** Every waiting call goes on, and nothing waits any more. */
  letGo(): void { this.waits = []; for (const h of this.held.splice(0)) h.go(); }
  waiting(): number { return this.held.length; }
  of(...names: Name[]): Seen[] { return this.calls.filter((c) => names.includes(c.name)); }
  clear(): void { this.calls.length = 0; }

  async install(context: BrowserContext): Promise<void> {
    await context.route((u) => /\/v1\/help-desk\/(home|search|items\/[^/]+(\/helped)?)\/?$/.test(u.pathname), (r) => this.take(r));
  }
  private async take(route: Route): Promise<void> {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const send = (status: number, body: unknown) => route.fulfill({ status, headers: { ...CORS, 'cache-control': 'no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => undefined);
    const url = new URL(req.url());
    const [, end, rawId, yes] = /\/v1\/help-desk\/(home|search|items\/([^/]+)(\/helped)?)\/?$/.exec(url.pathname)!;
    const [q, topic] = [url.searchParams.get('q'), url.searchParams.get('topic')];
    const name: Name = end === 'home' ? 'home' : end === 'search' ? (topic === null ? 'search' : 'topic') : yes ? 'helped' : 'open';
    if (req.method() !== (name === 'helped' ? 'POST' : 'GET')) return void (await send(404, { message: 'Not Found' }));
    const seen: Seen = { name, path: url.pathname, q, topic, id: rawId ? decodeURIComponent(rawId) : null, email: emailOf(req.headers()['authorization']), status: 0, at: Date.now() };
    this.calls.push(seen);
    const t = this.troubles.find((x) => x.name === name && x.times > 0);
    if (t) t.times -= 1;
    const [status, body] = !seen.email ? [401, { message: 'Unauthorized' }] : t?.what === 'error' ? [500, { message: 'Internal Server Error' }] : t?.what === 'refused' ? [403, { error: 'NO_RECORD' }] : this.answer(seen);
    seen.status = t?.what === 'offline' ? 'offline' : status;
    const settled = structuredClone(body);
    if (this.waits.some((w) => w(seen))) await new Promise<void>((go) => { this.held.push({ seen, go }); });
    if (t?.what === 'offline') return void (await route.abort('internetdisconnected').catch(() => undefined));
    await send(status, settled);
  }
  private answer(s: Seen): [number, unknown] {
    const d = this.per.get(s.email!) ?? this.desk;
    if (s.name === 'home') return [200, { welcome: d.welcome, topics: d.topics, often: d.often }];
    if (s.name === 'search') {
      if (s.q === null || !s.q.trim() || [...s.q.trim()].length > 100) return [400, { error: 'BAD_QUERY' }];
      const found = d.finds[s.q.trim()] ?? [];
      return [200, { total: found.length, items: found.slice(0, 100) }];
    }
    if (s.name === 'topic') {
      if (s.q !== null || !s.topic) return [400, { error: 'BAD_QUERY' }];
      const topic = d.topics.find((x) => x.id === s.topic && x.id !== 'private');
      const items = topic ? d.inTopic[s.topic] ?? [] : [];
      return [200, { topic: topic ?? null, total: items.length, items: items.slice(0, 100) }];
    }
    const a = d.answers.find((x) => x.id === s.id);
    return a ? [200, s.name === 'open' ? a : {}] : [404, { error: 'Not found' }];
  }
}
