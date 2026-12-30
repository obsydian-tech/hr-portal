import type { BrowserContext, Page, Route } from '@playwright/test';

/**
 * NH-465: a stand-in in the browser for the seven calls of an employee's own questions, and for the change requests of My details that My questions
 * shows beside them. It answers as spec section 5 fixes them (nh-465.spec.ts proves the real server does the same): a mark that is not the one it
 * gave is FORM_CHANGED, an old version is STALE_VERSION, a request sent twice is one question. Every call is written down with who made it and what it
 * held. A call can fail, or wait until the test lets it go. No AWS, no AI. Every company, person and word is invented.
 */
export type Name = 'form' | 'send' | 'list' | 'one' | 'reply' | 'outcome' | 'private' | 'changes';
export type Readers = { hr: boolean; names: string[] };
export type Extra = { id: string; label: string; kind: string; required: boolean; choices?: string[] };
export type Topic = { id: string; name: string; extra_questions: Extra[]; readers: Readers; seen: string };
export type Message = { id: string; side: 'asker' | 'hr'; name: string | null; at: string; words: string };
export type Question = {
  id: string; title: string; topic: string | null; extra: { id: string; label: string; kind: string; value: unknown }[]; state: 'WAITING' | 'EMPLOYEE' | 'CLOSED'; hr_last: 'reply' | 'ask' | null; closed_by: 'asker' | 'hr' | null; asked_at: string; changed_at: string;
  reply_by: string; reply_days: number; version: number; readers: Readers; seen: string; after_send: string | null; messages: Message[];
};
export type Contact = { name: string; job_title: string | null; phone: string | null; email: string | null; in_hr: boolean };
export type Change = { request_id: string; request_type: string; status: 'waiting' | 'approved' | 'declined' | 'cancelled'; created_at: string; decided_at: string | null; effective_from: string | null; reason: string | null; file_name: string | null };
export type Desk = { topics: Topic[]; none: { readers: Readers; seen: string }; questions: Question[]; more: boolean; private: { people: Contact[]; outside: { kind: 'ccma' } | null }; changes: Change[] };
export type Seen = { name: Name; id: string | null; body: any; email: string | null; status: number | 'offline' };
export type Trouble = 'error' | 'offline' | [number, unknown];

export const HR_ONLY: Readers = { hr: true, names: [] };
export const AFTER = 'HR answers within two working days, by Wednesday 13 January.';
export const SENT_AT = '2027-01-11T07:14:00.000Z';
export const LETTER: Extra[] = [
  { id: 'who', label: 'Who is the letter for?', kind: 'text', required: true }, { id: 'more', label: 'Anything else?', kind: 'long_text', required: false }, { id: 'when', label: 'When do you need it?', kind: 'date', required: true },
  { id: 'copies', label: 'How many copies?', kind: 'number', required: false }, { id: 'how', label: 'How do you want it?', kind: 'choice', required: false, choices: ['Printed', 'By email'] }, { id: 'pay', label: 'Must it show your pay?', kind: 'yes_no', required: false },
];
export const topic = (id: string, name: string, more: Partial<Topic> = {}): Topic => ({ id, name, extra_questions: [], readers: HR_ONLY, seen: `seen-${id}-1`, ...more });
export const question = (id: string, more: Partial<Question> = {}): Question => ({
  id, title: `Question ${id}`, topic: null, extra: [], state: 'WAITING', hr_last: null, closed_by: null, asked_at: SENT_AT, changed_at: SENT_AT, reply_by: '2027-01-13', reply_days: 2, version: 1, readers: HR_ONLY, seen: `readers-${id}-1`, after_send: null,
  messages: [{ id: `${id}-m1`, side: 'asker', name: 'Zodwa Ngcobo', at: SENT_AT, words: `Words of ${id}` }], ...more,
});
export const hrSaid = (words: string, at = '2027-01-12T08:30:00.000Z', id = 'hr1'): Message => ({ id, side: 'hr', name: 'Lerato Mokoena', at, words });
export const change = (id: string, more: Partial<Change> = {}): Change => ({ request_id: id, request_type: 'bank_account', status: 'waiting', created_at: '2027-01-07T08:00:00.000Z', decided_at: null, effective_from: null, reason: null, file_name: null, ...more });
export const emptyDesk = (): Desk => ({
  topics: [topic('leave', 'Leave and sick days'), topic('pay', 'Pay and payslips', { readers: { hr: true, names: ['Johan Visser'] } }), topic('letters', 'Letters and certificates', { extra_questions: LETTER })],
  none: { readers: HR_ONLY, seen: 'seen-none-1' }, questions: [], more: false, private: { people: [], outside: { kind: 'ccma' } }, changes: [],
});

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
function emailOf(authorization: string | undefined): string | null {
  const m = /^Bearer eyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]*$/.exec(authorization ?? '');
  try { return m ? String(JSON.parse(Buffer.from(m[1]!, 'base64url').toString('utf8')).email) : null; } catch { return null; }
}
const OURS = /\/v1\/help-desk\/(?:(ask-form)|(private-contacts)|questions(?:\/([^/]+)(?:\/(reply|outcome))?)?)\/?$/;

export class MineFake {
  desk: Desk = emptyDesk();
  /** What one person sees instead, by email. */
  readonly per = new Map<string, Desk>();
  readonly calls: Seen[] = [];
  private readonly sent = new Map<string, { content: string; id: string }>();
  private troubles: { name: Name; what: Trouble; times: number }[] = [];
  private waits: Name[] = [];
  private held: (() => void)[] = [];

  /** The next `times` calls of this kind go wrong. */
  trouble(name: Name, what: Trouble = 'error', times = 1): void { this.troubles.push({ name, what, times }); }
  /** Calls of this kind wait (their answer is settled first) until letGo(). */
  hold(name: Name): void { this.waits.push(name); }
  letGo(): void { this.waits = []; for (const go of this.held.splice(0)) go(); }
  waiting(): number { return this.held.length; }
  of(...names: Name[]): Seen[] { return this.calls.filter((c) => names.includes(c.name)); }
  clear(): void { this.calls.length = 0; }

  /** `page` too, for the change requests: the usual "none" of the fixtures is set on the page itself. */
  async install(context: BrowserContext, page?: Page): Promise<void> {
    await context.route((u) => OURS.test(u.pathname), (r) => this.take(r));
    if (page) await page.route((u) => /\/v1\/me\/requests\/?$/.test(u.pathname), (r) => (r.request().method() === 'POST' ? r.fallback() : this.take(r)));
  }
  private async take(route: Route): Promise<void> {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const send = (status: number, body: unknown) => route.fulfill({ status, headers: { ...CORS, 'cache-control': 'no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => undefined);
    const m = OURS.exec(new URL(req.url()).pathname);
    const post = req.method() === 'POST';
    const name: Name | null = !m ? 'changes' : m[1] ? 'form' : m[2] ? 'private' : m[4] ? (post ? (m[4] as Name) : null) : m[3] ? (post ? null : 'one') : post ? 'send' : 'list';
    if (!name) return void (await send(404, { message: 'Not Found' }));
    let body: any = null;
    try { body = req.postDataJSON(); } catch { body = req.postData(); }
    const seen: Seen = { name, id: m?.[3] ? decodeURIComponent(m[3]) : null, body, email: emailOf(req.headers()['authorization']), status: 0 };
    this.calls.push(seen);
    const t = this.troubles.find((x) => x.name === name && x.times > 0);
    if (t) t.times -= 1;
    const [status, answer] = !seen.email ? [401, { message: 'Unauthorized' }] : Array.isArray(t?.what) ? t.what : t?.what === 'error' ? [500, { message: 'Internal Server Error' }] : this.answer(seen);
    seen.status = t?.what === 'offline' ? 'offline' : status;
    const settled = structuredClone(answer);
    if (this.waits.includes(name)) await new Promise<void>((go) => { this.held.push(go); });
    if (t?.what === 'offline') return void (await route.abort('internetdisconnected').catch(() => undefined));
    await send(status, settled);
  }
  private answer(s: Seen): [number, unknown] {
    const d = this.per.get(s.email!) ?? this.desk;
    const b = s.body ?? {};
    if (s.name === 'form') return [200, { topics: d.topics, none: d.none }];
    if (s.name === 'private') return [200, d.private];
    if (s.name === 'changes') return [200, { requests: d.changes }];
    if (s.name === 'list') return [200, { more: d.more, questions: d.questions.map(({ id, title, topic: t, state, hr_last, closed_by, asked_at, changed_at }) => ({ id, title, topic: t, state, hr_last, closed_by, asked_at, changed_at })) }];
    if (s.name === 'send') return this.ask(d, s, b);
    const q = d.questions.find((x) => x.id === s.id);
    if (!q) return [404, { error: 'Not found' }];
    if (s.name === 'one') return [200, q];
    if (typeof b.request_id !== 'string') return [400, { error: 'INVALID_FIELD', field: 'request_id' }];
    if (s.name === 'reply' && !b.words) return [400, { error: 'INVALID_FIELD', field: 'words' }];
    const key = `${s.email} ${q.id} ${b.request_id}`;
    const content = JSON.stringify([s.name, b.outcome, b.words]);
    const old = this.sent.get(key);
    if (old) return old.content === content ? [200, q] : [409, { error: 'REQUEST_USED', id: q.id }];
    if (b.words && b.seen !== q.seen) return [409, { error: 'FORM_CHANGED' }];
    if (b.outcome === 'sorted' && b.version !== q.version) return [409, { error: 'STALE_VERSION' }];
    this.sent.set(key, { content, id: q.id });
    if (b.words) q.messages.push({ id: `mine-${q.messages.length}`, side: 'asker', name: q.messages[0]?.name ?? null, at: '2027-01-13T06:00:00.000Z', words: b.words });
    Object.assign(q, { version: q.version + 1, changed_at: '2027-01-13T06:00:00.000Z' }, b.outcome === 'sorted' ? { state: 'CLOSED', closed_by: 'asker', after_send: null } : { state: 'WAITING', closed_by: null, after_send: AFTER });
    return [200, q];
  }
  private ask(d: Desk, s: Seen, b: any): [number, unknown] {
    for (const f of ['request_id', 'words', 'topic_id', 'seen']) if (typeof b[f] !== 'string') return [400, { error: 'INVALID_FIELD', field: f }];
    const key = `${s.email} ${b.request_id}`;
    const content = JSON.stringify([b.words, b.topic_id, b.extra ?? {}]);
    const old = this.sent.get(key);
    if (old) return old.content === content ? [200, d.questions.find((q) => q.id === old.id)] : [409, { error: 'REQUEST_USED', id: old.id }];
    const t = b.topic_id ? d.topics.find((x) => x.id === b.topic_id) : null;
    if (t === undefined) return [400, { error: 'INVALID_FIELD', field: 'topic_id' }];
    if (b.seen !== (t ?? d.none).seen) return [409, { error: 'FORM_CHANGED' }];
    const id = `q-sent-${this.sent.size + 1}`;
    const q = question(id, {
      title: String(b.words).split('\n')[0]!.slice(0, 60), topic: t?.name ?? null, readers: (t ?? d.none).readers, after_send: AFTER, messages: [{ id: `${id}-m1`, side: 'asker', name: 'Zodwa Ngcobo', at: SENT_AT, words: b.words }],
      extra: (t?.extra_questions ?? []).filter((e) => b.extra?.[e.id] !== undefined).map((e) => ({ id: e.id, label: e.label, kind: e.kind, value: b.extra[e.id] })),
    });
    d.questions.unshift(q);
    this.sent.set(key, { content, id });
    return [201, q];
  }
}
