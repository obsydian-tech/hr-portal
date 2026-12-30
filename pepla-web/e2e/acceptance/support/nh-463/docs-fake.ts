import type { BrowserContext, Route } from '@playwright/test';
import { DEPARTMENTS, TOPICS, sast } from '../nh-461/desk-fake';

/**
 * NH-463: a stand-in in the browser for HR's answer calls with documents, the upload, the store, the check and the file links, for the page tests.
 * It keeps its own library and uploads and answers as spec section 4 fixes them (nh-463.spec.ts proves the real server does the same): versions,
 * 409 STALE_VERSION, REQUEST_USED, an upload that is READY or REFUSED, `file` on answers and never a key. Every call is written down, the store's
 * too. A test can make the next call of one kind fail, or hold calls until it lets them go. No AWS, no AI. Every company, person and word is invented.
 */
export type Body = Record<string, any>;
export type DocFile = { name: string; type: string; size: number; pages: number | null; has_words: boolean };
export type Version = { version: number; kind: string; title: string; words?: string; summary?: string; url?: string; file?: DocFile; topic_id: string; audience: Body; review_on: string };
export type Item = { id: string; state: 'DRAFT' | 'PUBLISHED' | 'OFF'; versions: Version[]; published_version: number | null; confirmed_at: string | null; confirmed_by_name: string | null; request?: string; upload?: string };
export type Upload = { id: string; request_id: string; name: string; type: string; size: number; state: 'WAITING' | 'READY' | 'REFUSED'; sent: number | null; file?: DocFile; used: boolean };
export type Name = 'list' | 'create' | 'get' | 'save' | 'publish' | 'unpublish' | 'topics' | 'people' | 'upload' | 'store' | 'check' | 'file' | 'staffFile' | 'download';
export type Seen = { name: Name; method: string; path: string; id: string | null; body: any; query: Record<string, string>; headers: Record<string, string>; status: number | 'offline' };
export type Trouble = 'error' | 'offline' | Body & { status: number };

export const PDF = 'application/pdf';
export const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const STORE = 'https://store.made.example';
export const FILES = 'https://files.made.example';
/** What the file link answers, as plain text so a tab shows it (the page under test never reads it). */
export const BYTES = '%PDF-1.4 made up for the page tests';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PUT, OPTIONS' };
const content = (b: Body, file?: DocFile): Omit<Version, 'version'> => ({ kind: b['kind'], title: String(b['title'] ?? '').trim(), ...(b['kind'] === 'document' ? { file } : b['kind'] === 'link' ? { summary: b['summary'], url: b['url'] } : { words: String(b['words'] ?? '').trim() }), topic_id: b['topic_id'], audience: b['audience'], review_on: b['review_on'] });
const same = (a: Body, b: Body): boolean => ['kind', 'title', 'words', 'summary', 'url', 'file', 'topic_id', 'audience', 'review_on'].every((k) => JSON.stringify(a[k] ?? null) === JSON.stringify(b[k] ?? null));

export class DocsFake {
  readonly items: Item[] = [];
  readonly uploads: Upload[] = [];
  readonly calls: Seen[] = [];
  topics = TOPICS;
  departments = DEPARTMENTS;
  /** How the check answers a file, by its name. Anything not here: READY, 6 pages for a PDF, with words. */
  readonly verdicts = new Map<string, { refused?: string; pages?: number | null; has_words?: boolean }>();
  /** The file a staff member opens, by item id (the staff side's own call). */
  readonly staffFiles = new Set<string>();
  private troubles: { name: Name; what: Trouble; times: number }[] = [];
  private waits: ((s: Seen) => boolean)[] = [];
  private held: (() => void)[] = [];
  private made = 0;

  trouble(name: Name, what: Trouble = 'error', times = 1): void { this.troubles.push({ name, what, times }); }
  /** Calls like this wait (before any work) until letGo(). */
  hold(like: (s: Seen) => boolean): void { this.waits.push(like); }
  letGo(): void { this.waits = []; for (const go of this.held.splice(0)) go(); }
  waiting(): number { return this.held.length; }
  of(...names: Name[]): Seen[] { return this.calls.filter((c) => names.includes(c.name)); }
  writes(): string[] { return this.of('create', 'save', 'publish', 'unpublish').map((c) => c.name); }
  clear(): void { this.calls.length = 0; }
  latest(it: Item): Version { return it.versions.at(-1)!; }

  /** A document already in the library. */
  add(more: Partial<Version> & { id?: string; state?: Item['state'] } = {}): Item {
    const { id, state = 'PUBLISHED', ...v } = more;
    const kind = v.kind ?? 'document';
    const it: Item = {
      id: id ?? `itm_doc${String(++this.made).padStart(23, '0')}`, state, published_version: state === 'DRAFT' ? null : 1, confirmed_at: state === 'DRAFT' ? null : '2027-01-04T08:00:00.000Z', confirmed_by_name: state === 'DRAFT' ? null : 'Lerato Mokoena',
      versions: [{ version: 1, kind, title: 'Leave policy', ...(kind === 'document' ? { file: { name: 'leave-policy.pdf', type: PDF, size: 317_440, pages: 6, has_words: true } } : { words: 'Twenty days.' }), topic_id: 'leave', audience: { kind: 'all' }, review_on: sast(200), ...v }],
    };
    this.items.push(it);
    return it;
  }
  otherSaves(it: Item, more: Partial<Version> = {}): void { it.versions.push({ ...this.latest(it), ...more, version: this.latest(it).version + 1 }); }

  private answer(it: Item): Body { return { id: it.id, ...this.latest(it), state: it.state, published_version: it.published_version, confirmed_at: it.confirmed_at, confirmed_by_name: it.confirmed_by_name, searchable: true }; }
  private listed(it: Item): Body {
    const shown = it.state === 'PUBLISHED' ? it.versions.find((v) => v.version === it.published_version)! : this.latest(it);
    const { words: _w, ...rest } = { ...this.answer(it), ...shown, version: this.latest(it).version } as Body;
    return { ...rest, due: false };
  }
  private list(q: Record<string, string>): [number, Body] {
    const size = Number(q['page_size'] ?? 8);
    if (size !== 8 && size !== 100) return [400, { error: 'BAD_QUERY' }];
    const all = this.items.map((it) => this.listed(it));
    const rows = all.filter((r) => !q['kind'] || r['kind'] === q['kind']);
    const page = Math.min(Number(q['page'] ?? 1), Math.max(1, Math.ceil(rows.length / size)));
    const live = this.items.filter((i) => i.state === 'PUBLISHED').length;
    return [200, { items: rows.slice((page - 1) * size, page * size), total: rows.length, page, page_size: size, published: live, drafts: this.items.length - live, counts: { all: all.length, ...Object.fromEntries(['question', 'article', 'document', 'link'].map((k) => [k, all.filter((r) => r['kind'] === k).length])) } }];
  }
  /** The upload a save names: READY, not used. */
  private usable(id: unknown): Upload | null { const u = this.uploads.find((x) => x.id === id); return u && u.state === 'READY' && !u.used ? u : null; }
  private bad(b: Body, it?: Item, newFile?: boolean): Body | null {
    const problems: string[] = [];
    if (!['question', 'article', 'link', 'document'].includes(b['kind'])) problems.push('kind');
    const t = String(b['title'] ?? '').trim();
    if (!t || t.length > 200) problems.push('title');
    if (b['kind'] === 'document' && (b['words'] || b['summary'] || b['url'])) problems.push('words');
    if (b['kind'] === 'document' && (newFile ?? true) && !this.usable(b['upload_id'])) problems.push('upload_id');
    if (!this.topics.some((x) => x.id === b['topic_id'] && x.shown) && !(it && this.latest(it).topic_id === b['topic_id'])) problems.push('topic_id');
    const a = b['audience'] as Body | undefined;
    if (!a || !(a['kind'] === 'department' ? typeof a['department'] === 'string' && a['department'] : ['all', 'hr'].includes(a['kind'])) || Object.keys(a).length !== (a['kind'] === 'department' ? 2 : 1)) problems.push('audience');
    if (!/^\d{4}-\d\d-\d\d$/.test(b['review_on'] ?? '') || b['review_on'] <= sast()) problems.push('review_on');
    return problems.length ? { error: 'INVALID_ITEM', problems: problems.map((field) => ({ field, code: 'INVALID' })) } : null;
  }
  private work(s: Seen): [number, Body] {
    const b: Body = s.body ?? {};
    if (s.name === 'topics') return [200, { version: 1, standard: false, value: { topics: this.topics.map((t) => ({ ...t, reply_days: null, answerers: [], extra_questions: [] })) }, fixed_topics: [{ id: 'private', name: 'Something private' }] }];
    if (s.name === 'people') return [200, { people: [], total: 0, page: 1, page_size: 50, departments: this.departments, company_departments: [], counts: { people: 40, starting_soon: 0 }, capped: false }];
    if (s.name === 'list') return this.list(s.query);
    if (s.name === 'upload') {
      if (b['for'] !== 'document') return [400, { error: 'INVALID_FIELD', field: 'for' }];
      if (typeof b['request_id'] !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(b['request_id'])) return [400, { error: 'INVALID_FIELD', field: 'request_id' }];
      if (![PDF, WORD].includes(b['type'])) return [400, { error: 'INVALID_FIELD', field: 'type' }];
      if (typeof b['name'] !== 'string' || !b['name'] || b['name'].length > 200 || !(b['type'] === PDF ? /\.pdf$/i : /\.docx$/i).test(b['name'])) return [400, { error: 'INVALID_FIELD', field: 'name' }];
      if (!Number.isInteger(b['size']) || b['size'] < 1 || b['size'] > 10_485_760) return [400, { error: 'INVALID_FIELD', field: 'size' }];
      if (this.uploads.some((u) => u.request_id === b['request_id'])) return [409, { error: 'REQUEST_USED' }];
      const u: Upload = { id: `upl_${String(++this.made).padStart(26, '0')}`, request_id: b['request_id'], name: b['name'], type: b['type'], size: b['size'], state: 'WAITING', sent: null, used: false };
      this.uploads.push(u);
      return [201, { upload_id: u.id, url: `${STORE}/in/${u.id}?signed=1`, headers: { 'Content-Type': u.type }, expires_in: 900 }];
    }
    if (s.name === 'store') {
      const u = this.uploads.find((x) => x.id === s.id);
      if (!u || s.headers['content-type'] !== u.type) return [403, { error: 'SignatureDoesNotMatch' }];
      u.sent = Number(s.body ?? 0);
      return [200, {}];
    }
    if (s.name === 'check') {
      const u = this.uploads.find((x) => x.id === s.id);
      if (!u) return [404, { error: 'Not found' }];
      if (u.state === 'WAITING') {
        if (u.sent === null) return [409, { error: 'NO_FILE' }];
        const v = this.verdicts.get(u.name) ?? {};
        if (v.refused || u.sent !== u.size) Object.assign(u, { state: 'REFUSED' });
        else Object.assign(u, { state: 'READY', file: { name: u.name, type: u.type, size: u.size, pages: u.type === PDF ? (v.pages === undefined ? 6 : v.pages) : null, has_words: v.has_words ?? true } });
      }
      return [200, u.state === 'READY' ? { state: 'READY', file: u.file } : { state: 'REFUSED', code: this.verdicts.get(u.name)?.refused ?? 'BROKEN' }];
    }
    if (s.name === 'download') return [200, {}];
    if (s.name === 'staffFile') return this.staffFiles.has(s.id!) ? [200, { url: `${FILES}/staff/${s.id}`, expires_in: 300 }] : [404, { error: 'Not found' }];
    if (s.name === 'create') {
      if (typeof b['request_id'] !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(b['request_id'])) return [400, { error: 'INVALID_FIELD', field: 'request_id' }];
      const was = this.items.find((i) => i.request === b['request_id']);
      if (was) return was.upload === b['upload_id'] && same(content(b, was.versions[0]!.file), was.versions[0]!) ? [200, this.answer(was)] : [409, { error: 'REQUEST_USED', id: was.id }];
      const no = this.bad(b);
      if (no) return [400, no];
      const u = b['kind'] === 'document' ? this.usable(b['upload_id'])! : null;
      if (u) u.used = true;
      const it: Item = { id: `itm_new${String(++this.made).padStart(23, '0')}`, state: 'DRAFT', versions: [{ version: 1, ...content(b, u?.file) }], published_version: null, confirmed_at: null, confirmed_by_name: null, request: b['request_id'], ...(u ? { upload: u.id } : {}) };
      this.items.push(it);
      return [201, this.answer(it)];
    }
    const it = this.items.find((i) => i.id === s.id);
    if (!it) return [404, { error: 'Not found' }];
    if (s.name === 'get') return [200, this.answer(it)];
    if (s.name === 'file') {
      const n = s.query['version'] ? Number(s.query['version']) : this.latest(it).version;
      const v = it.versions.find((x) => x.version === n);
      return v?.file ? [200, { url: `${FILES}/hr/${it.id}/${n}`, expires_in: 300 }] : [404, { error: 'Not found' }];
    }
    if (!Number.isInteger(b['version']) || b['version'] < 1) return [400, { error: 'INVALID_FIELD', field: 'version' }];
    if (b['version'] !== this.latest(it).version) return [409, { error: 'STALE_VERSION', version: this.latest(it).version }];
    if (s.name === 'save') {
      const newFile = b['upload_id'] !== undefined;
      const no = this.bad(b, it, newFile);
      if (no) return [400, no];
      const u = newFile ? this.usable(b['upload_id'])! : null;
      const next = content(b, u?.file ?? this.latest(it).file);
      if (!same(next, this.latest(it))) it.versions.push({ version: this.latest(it).version + 1, ...next });
      if (u) u.used = true;
    } else if (s.name === 'publish') Object.assign(it, { state: 'PUBLISHED', published_version: this.latest(it).version, confirmed_at: new Date().toISOString(), confirmed_by_name: 'Nandi Buthelezi' });
    else if (it.state === 'PUBLISHED') it.state = 'OFF';
    return [200, this.answer(it)];
  }

  async install(context: BrowserContext): Promise<void> {
    await context.route((u) => /\/v1\/help-desk\/(hr\/items|hr\/uploads|uploads\/[^/]+\/check|settings\/topics)(\/|$)/.test(u.pathname) || /\/v1\/people\/?$/.test(u.pathname) || /\/v1\/help-desk\/items\/[^/]+\/file\/?$/.test(u.pathname) || u.origin === STORE || u.origin === FILES, (r) => this.take(r));
  }
  private name(method: string, url: URL): [Name | undefined, string | null] {
    if (url.origin === STORE) return [method === 'PUT' ? 'store' : undefined, decodeURIComponent(url.pathname.split('/').at(-1)!)];
    if (url.origin === FILES) return [method === 'GET' ? 'download' : undefined, null];
    const p = url.pathname;
    let m: RegExpExecArray | null;
    if (/\/people\/?$/.test(p)) return [method === 'GET' ? 'people' : undefined, null];
    if (/settings\/topics/.test(p)) return [method === 'GET' ? 'topics' : undefined, null];
    if (/\/hr\/uploads\/?$/.test(p)) return [method === 'POST' ? 'upload' : undefined, null];
    if ((m = /\/uploads\/([^/]+)\/check\/?$/.exec(p))) return [method === 'POST' ? 'check' : undefined, decodeURIComponent(m[1]!)];
    if ((m = /\/v1\/help-desk\/items\/([^/]+)\/file\/?$/.exec(p))) return [method === 'GET' ? 'staffFile' : undefined, decodeURIComponent(m[1]!)];
    m = /\/hr\/items\/([^/]+)(?:\/(\w+))?\/?$/.exec(p);
    const id = m?.[1] ? decodeURIComponent(m[1]) : null;
    const key = `${method} ${m?.[2] ?? (id ? 'one' : 'all')}`;
    const NAMES: Record<string, Name> = { 'GET all': 'list', 'POST all': 'create', 'GET one': 'get', 'PUT one': 'save', 'POST publish': 'publish', 'POST unpublish': 'unpublish', 'GET file': 'file' };
    return [NAMES[key], id];
  }
  private async take(route: Route): Promise<void> {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...CORS, 'access-control-allow-headers': 'authorization, content-type' } });
    const url = new URL(req.url());
    const [name, id] = this.name(req.method(), url);
    const send = (status: number, body: unknown) => route.fulfill({ status, headers: { ...CORS, 'cache-control': 'no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => undefined);
    if (!name) return void (await send(404, { message: 'Not Found' }));
    let body: any = null;
    if (name === 'store') body = req.postDataBuffer()?.length ?? 0;
    else try { body = JSON.parse(req.postData() ?? 'null'); } catch { body = req.postData(); }
    const seen: Seen = { name, method: req.method(), path: url.pathname, id, body, query: Object.fromEntries(url.searchParams), headers: req.headers(), status: 0 };
    this.calls.push(seen);
    if (this.waits.some((w) => w(seen))) await new Promise<void>((go) => { this.held.push(go); });
    if (!['store', 'download'].includes(name) && !/^Bearer eyJ/.test(req.headers()['authorization'] ?? '')) { seen.status = 401; return void (await send(401, { message: 'Unauthorized' })); }
    const t = this.troubles.find((x) => x.name === name && x.times > 0);
    if (t) t.times -= 1;
    if (t?.what === 'offline') { seen.status = 'offline'; return void (await route.abort('internetdisconnected').catch(() => undefined)); }
    if (t) { const [status, b] = t.what === 'error' ? [500, { message: 'Internal Server Error' }] : [(t.what as Body)['status'], t.what]; seen.status = status; const { status: _s, ...rest } = b as Body; return void (await send(status, rest)); }
    const [status, answer] = this.work(seen);
    seen.status = status;
    if (name === 'download') return void (await route.fulfill({ status: 200, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' }, body: BYTES }).catch(() => undefined));
    await send(status, answer);
  }
}
