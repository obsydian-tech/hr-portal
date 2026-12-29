import type { BrowserContext, Route } from '@playwright/test';

/**
 * NH-461: a stand-in in the browser for the seven answer calls, the topics setting and the people list, for the page tests. It keeps its own
 * library and answers as spec section 3 fixes it (nh-461.spec.ts proves the real server does the same): versions, 409 STALE_VERSION, a repeat
 * answered 200 and REQUEST_USED with the id. Every call is written down. A test can make the next call of one kind fail, get lost on the way
 * back, or wait; and can act as the other person. No AWS, no AI. Every company, person and word is invented.
 */
export type Body = Record<string, any>;
export type Version = { version: number; kind: string; title: string; words?: string; summary?: string; url?: string; topic_id: string; audience: Body; review_on: string };
export type Item = { id: string; state: 'DRAFT' | 'PUBLISHED' | 'OFF'; versions: Version[]; published_version: number | null; confirmed_at: string | null; confirmed_by_name: string | null; due?: boolean; request?: string };
export type Seen = { name: Name; method: string; path: string; id: string | null; body: any; query: Record<string, string>; status: number | 'lost' | 'offline' };
export type Name = 'list' | 'create' | 'get' | 'save' | 'publish' | 'unpublish' | 'versions' | 'topics' | 'people';
/** 500 and offline: the call does nothing. lost: it does its work and the answer never arrives. */
export type Trouble = 'error' | 'offline' | 'lost';

const DAY = 86_400_000;
export const sast = (days = 0): string => new Date(Date.now() + 2 * 3600_000 + days * DAY).toISOString().slice(0, 10);
/** The same day next year, South African time. */
export const inAYear = (): string => { const t = sast(); return `${Number(t.slice(0, 4)) + 1}${t.slice(4) === '-02-29' ? '-02-28' : t.slice(4)}`; };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const longDay = (d: string): string => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

/** In the company's own order. "Old topic" is hidden. */
export const TOPICS = [{ id: 'leave', name: 'Leave and sick days', shown: true }, { id: 'pay', name: 'Pay and payslips', shown: true }, { id: 't-old', name: 'Old topic', shown: false }, { id: 't-1', name: 'Bakery floor', shown: true }];
export const DEPARTMENTS = ['Dispatch', 'Packing', 'Site'];
/** A department list of the company that no person is in: it may never be offered. */
const NOT_THESE = ['Engineering', 'Finance', 'Operations'];
export const OTHER = 'Sizwe Ndaba';

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PUT, OPTIONS' };
const content = (b: Body): Omit<Version, 'version'> => ({ kind: b['kind'], title: String(b['title'] ?? '').trim(), ...(b['kind'] === 'link' ? { summary: String(b['summary'] ?? '').trim(), url: String(b['url'] ?? '').trim() } : { words: String(b['words'] ?? '').trim() }), topic_id: b['topic_id'], audience: b['audience'], review_on: b['review_on'] });
const same = (a: Body, b: Body, withDay: boolean): boolean => ['kind', 'title', 'words', 'summary', 'url', 'topic_id', 'audience', ...(withDay ? ['review_on'] : [])].every((k) => JSON.stringify(a[k] ?? null) === JSON.stringify(b[k] ?? null));

export class AnswersFake {
  readonly items: Item[] = [];
  readonly calls: Seen[] = [];
  topics: { id: string; name: string; shown: boolean }[] = TOPICS;
  departments: string[] = DEPARTMENTS;
  /** Whole-library totals to answer instead of the real ones. */
  totals: { published: number; drafts: number } | null = null;
  confirmer = 'Nandi Buthelezi';
  private troubles: { name: Name; what: Trouble; times: number }[] = [];
  private holding = new Set<Name>();
  private held: (() => void)[] = [];
  private made = 0;

  /** The next `times` calls of this kind go wrong. */
  trouble(name: Name, what: Trouble, times = 1): void { this.troubles.push({ name, what, times }); }
  hold(name: Name): void { this.holding.add(name); }
  release(): void { this.holding.clear(); for (const go of this.held.splice(0)) go(); }
  of(...names: Name[]): Seen[] { return this.calls.filter((c) => names.includes(c.name)); }
  /** The writes, in order: "create", "save", "publish", "unpublish". */
  writes(): string[] { return this.of('create', 'save', 'publish', 'unpublish').map((c) => c.name); }
  clear(): void { this.calls.length = 0; }

  add(more: Partial<Version> & Partial<Pick<Item, 'state' | 'confirmed_at' | 'confirmed_by_name' | 'due'>> & { id?: string } = {}): Item {
    const { id, state = 'PUBLISHED', confirmed_at, confirmed_by_name, due, ...v } = more;
    const live = state === 'PUBLISHED';
    const kind = v.kind ?? 'article';
    const it: Item = {
      id: id ?? `itm_made${String(++this.made).padStart(22, '0')}`, state, published_version: state === 'DRAFT' ? null : 1, confirmed_at: confirmed_at ?? (live ? '2027-01-04T08:00:00.000Z' : null), confirmed_by_name: confirmed_by_name === undefined ? (live ? 'Lerato Mokoena' : null) : confirmed_by_name, ...(due ? { due } : {}),
      versions: [{ version: 1, kind, title: 'Annual leave', ...(kind === 'link' ? { summary: 'One line.', url: 'https://made.example/' } : { words: 'Twenty days.' }), topic_id: 'leave', audience: { kind: 'all' }, review_on: sast(200), ...v }],
    };
    this.items.push(it);
    return it;
  }
  latest(it: Item): Version { return it.versions.at(-1)!; }
  /** Another HR person's own calls. */
  otherSaves(it: Item, more: Partial<Version>): void { it.versions.push({ ...this.latest(it), ...more, version: this.latest(it).version + 1 }); }
  otherPublishes(it: Item): void { this.live(it, OTHER); }
  private live(it: Item, by: string): void { Object.assign(it, { state: 'PUBLISHED', published_version: this.latest(it).version, confirmed_at: new Date().toISOString(), confirmed_by_name: by }); }

  private answer(it: Item): Body {
    return { id: it.id, ...this.latest(it), state: it.state, published_version: it.published_version, confirmed_at: it.confirmed_at, confirmed_by_name: it.confirmed_by_name, searchable: true };
  }
  private listed(it: Item): Body {
    const shown = it.state === 'PUBLISHED' ? it.versions.find((v) => v.version === it.published_version)! : this.latest(it);
    const { words: _w, ...rest } = { ...this.answer(it), ...shown, version: this.latest(it).version } as Body;
    return { ...rest, due: it.state === 'PUBLISHED' && (it.due ?? shown.review_on <= sast()) };
  }
  private list(q: Record<string, string>): Body {
    const words = (q['q'] ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const some = this.items.map((it) => ({ it, row: this.listed(it) })).filter(({ it, row }) => (!q['topic'] || row['topic_id'] === q['topic'])
      && (!q['state'] || (q['state'] === 'draft' ? it.state !== 'PUBLISHED' : q['state'] === 'due' ? row['due'] : it.state === 'PUBLISHED'))
      && words.every((w) => `${row['title']} ${row['summary'] ?? ''} ${(it.versions.find((v) => v.version === (it.state === 'PUBLISHED' ? it.published_version : this.latest(it).version))!.words ?? '')}`.toLowerCase().includes(w))).map((x) => x.row);
    const rows = some.filter((r) => !q['kind'] || r['kind'] === q['kind']);
    const page = Math.min(Number(q['page'] ?? 1), Math.max(1, Math.ceil(rows.length / 8)));
    const live = this.items.filter((i) => i.state === 'PUBLISHED').length;
    return {
      items: rows.slice((page - 1) * 8, page * 8), total: rows.length, page, page_size: 8, published: live, drafts: this.items.length - live, ...(this.totals ?? {}),
      counts: { all: some.length, ...Object.fromEntries(['question', 'article', 'document', 'link'].map((k) => [k, some.filter((r) => r['kind'] === k).length])) },
    };
  }
  private bad(b: Body, it?: Item): Body | null {
    const c = content(b);
    const problems: string[] = [];
    if (!['question', 'article', 'link'].includes(c.kind)) problems.push('kind');
    if (!c.title || c.title.length > 200) problems.push('title');
    if (c.kind === 'link' ? b['words'] : !c.words || c.words.length > 20_000) problems.push('words');
    if (c.kind === 'link' ? !c.summary || !/^https:\/\/./.test(c.url ?? '') : b['summary'] || b['url']) problems.push('url');
    if (!this.topics.some((t) => t.id === c.topic_id && t.shown) && !(it && this.latest(it).topic_id === c.topic_id)) problems.push('topic_id');
    const a = c.audience as Body | undefined;
    if (!a || !(a['kind'] === 'department' ? typeof a['department'] === 'string' && a['department'] : ['all', 'hr'].includes(a['kind'])) || Object.keys(a).length !== (a['kind'] === 'department' ? 2 : 1)) problems.push('audience');
    if (!/^\d{4}-\d\d-\d\d$/.test(c.review_on ?? '') || c.review_on <= sast()) problems.push('review_on');
    return problems.length ? { error: 'INVALID_ITEM', problems: problems.map((field) => ({ field, code: 'INVALID' })) } : null;
  }
  private work(name: Name, id: string | null, b: Body, q: Record<string, string>): [number, Body] {
    if (name === 'topics') return [200, { version: 1, standard: false, value: { topics: this.topics.map((t) => ({ ...t, reply_days: null, answerers: [], extra_questions: [] })) }, fixed_topics: [{ id: 'private', name: 'Something private' }] }];
    if (name === 'people') return [200, { people: [], total: 0, page: 1, page_size: 50, departments: this.departments, company_departments: NOT_THESE, counts: { people: 40, starting_soon: 0 }, capped: false }];
    if (name === 'list') return [200, this.list(q)];
    if (name === 'create') {
      if (typeof b['request_id'] !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(b['request_id'])) return [400, { error: 'INVALID_FIELD', field: 'request_id' }];
      const was = this.items.find((i) => i.request === b['request_id']);
      if (was) return same(content(b), was.versions[0]!, false) ? [200, this.answer(was)] : [409, { error: 'REQUEST_USED', id: was.id }];
      const no = this.bad(b);
      if (no) return [400, no];
      const it: Item = { id: `itm_new${String(++this.made).padStart(23, '0')}`, state: 'DRAFT', versions: [{ version: 1, ...content(b) }], published_version: null, confirmed_at: null, confirmed_by_name: null, request: b['request_id'] };
      this.items.push(it);
      return [201, this.answer(it)];
    }
    const it = this.items.find((i) => i.id === id);
    if (!it) return [404, { error: 'Not found' }];
    if (name === 'get') return [200, this.answer(it)];
    if (name === 'versions') return [200, { versions: [...it.versions].reverse() }];
    if (!Number.isInteger(b['version']) || b['version'] < 1) return [400, { error: 'INVALID_FIELD', field: 'version' }];
    if (b['version'] !== this.latest(it).version) return [409, { error: 'STALE_VERSION', version: this.latest(it).version }];
    if (name === 'save') {
      const no = this.bad(b, it);
      if (no) return [400, no];
      if (!same(content(b), this.latest(it), true)) it.versions.push({ version: this.latest(it).version + 1, ...content(b) });
    } else if (name === 'publish') this.live(it, this.confirmer);
    else if (it.state === 'PUBLISHED') it.state = 'OFF';
    return [200, this.answer(it)];
  }

  async install(context: BrowserContext): Promise<void> {
    await context.route((u) => /\/v1\/help-desk\/(hr\/items|settings\/topics)(\/|$)/.test(u.pathname) || /\/v1\/people\/?$/.test(u.pathname), (r) => this.take(r));
  }
  private async take(route: Route): Promise<void> {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const url = new URL(req.url());
    const [, rawId, act] = /\/hr\/items\/([^/]+)(?:\/(\w+))?\/?$/.exec(url.pathname) ?? [];
    const id = rawId ? decodeURIComponent(rawId) : null;
    const key = /\/people\/?$/.test(url.pathname) ? 'GET people' : /topics/.test(url.pathname) ? 'GET topics' : `${req.method()} ${act ?? (id ? 'one' : 'all')}`;
    const NAMES: Record<string, Name> = { 'GET people': 'people', 'GET topics': 'topics', 'GET all': 'list', 'POST all': 'create', 'GET one': 'get', 'PUT one': 'save', 'POST publish': 'publish', 'POST unpublish': 'unpublish', 'GET versions': 'versions' };
    const send = (status: number, body: unknown) => route.fulfill({ status, headers: { ...CORS, 'cache-control': 'no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => undefined);
    const name = NAMES[key];
    if (!name) return void (await send(404, { message: 'Not Found' }));
    let body: any = null;
    try { body = JSON.parse(req.postData() ?? 'null'); } catch { body = req.postData(); }
    const seen: Seen = { name, method: req.method(), path: url.pathname, id, body, query: Object.fromEntries(url.searchParams), status: 0 };
    this.calls.push(seen);
    if (this.holding.has(name)) await new Promise<void>((go) => { this.held.push(go); });
    if (!/^Bearer eyJ/.test(req.headers()['authorization'] ?? '')) { seen.status = 401; return void (await send(401, { message: 'Unauthorized' })); }
    const t = this.troubles.find((x) => x.name === name && x.times > 0);
    if (t) t.times -= 1;
    if (t?.what === 'error') { seen.status = 500; return void (await send(500, { message: 'Internal Server Error' })); }
    if (t?.what === 'offline') { seen.status = 'offline'; return void (await route.abort('internetdisconnected').catch(() => undefined)); }
    const [status, answer] = this.work(name, id, body ?? {}, seen.query);
    if (t?.what === 'lost') { seen.status = 'lost'; return void (await route.abort('connectionreset').catch(() => undefined)); }
    seen.status = status;
    await send(status, answer);
  }
}
