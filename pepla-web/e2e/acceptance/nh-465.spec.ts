import { ON_DEV, expect, test } from './support/fixtures';
import { devEmployeesApi, watchIdToken } from './support/nh-411/company-name';
import { byGroup, byName, item, question as oldQuestion, type Row } from './support/nh-458/world';
import {
  A, B, HR_WORDS, LETTER, LETTER_ANSWERS, LONG_AGO, NOW, TOPICS, WHO, WORDS, active, bodyOf, contacts, counted, form, groups, headOf, heads, hrMessage, hrSide, human, letIn, list, made, messagesOf, nameOf, one, outcome, page, pk, play,
  privateOnes, raw, reply, say, send, standIns, statusOf, times, topic, topics, writes, type Ask, type Made, type Played, type StandIn, type Step, type Topic,
} from './support/nh-465/world';
import { signOutInApp } from './support/nh-459/world';

/**
 * NH-465 (HD-08, red): an employee asks HR. Spec onboarding-cards/specs/NH-465.md (round 2 PASS; its notes N-1 to N-3 are in here). What these tests pin
 * beyond the spec is in cards/nh-465.md (T-465.n). This file: the seven server calls, AC-1 to AC-15 and the server half of AC-18, run once, at 1280,
 * before merge, with no browser (support/nh-465/play.mjs). Who can really read a question is asked of helpDeskHr. The pages (AC-16 to AC-21) are in
 * nh-465-page.spec.ts. The test system (AC-22) is at the end of this file.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the functions.');

/** Never in an answer, whatever the call: what HR keeps to itself, and how things are stored. */
const HIDDEN_FIELDS = /"(limit|handed_to|asker_id|person_id|by|away_id|opened\w*|notes?|note_id|topic_since|waiting_since|source|user_sub|answerers|what|expires_at|(hr_|person_|day_)?(pk|sk)|tenant_id|planted)"\s*:/;
const IDS = /\b(sipho|zodwa|manager|hr|admin|hradmin|named|away|standin|handed|member|left|nosignin|exhr|twin|ghost)-[ab]\b/;
const PLANT = 'PLANTED-SECRET';
/** A read or write that fails on purpose: HD-01 lets the error through, so API Gateway answers 500. */
const BROKEN = /^InternalServerError$/;
const brokeDown = (r: Played) => (r.threw ? BROKEN.test(r.threw.name) : r.value?.statusCode >= 500);
/** What holds for every step. `secret`: what somebody typed, which no log line may hold. */
function always(results: Played[], secret: string[] = []): void {
  const bad: string[] = [];
  for (const r of results.flatMap((x) => (x.crossed ? [x, x.crossed] : [x]))) {
    if (!r.value && !r.threw) continue;
    if (r.threw && !BROKEN.test(r.threw.name)) bad.push(`threw ${r.threw.name}: ${r.threw.message}`);
    if (!r.threw && Object.entries(r.value?.headers ?? {}).find(([k]) => k.toLowerCase() === 'cache-control')?.[1] !== 'no-store') bad.push(`no "no-store" on ${r.value?.statusCode}`);
    for (const c of r.calls) {
      if (c.ai || c.service === 'network') bad.push(`called ${c.service} ${c.op}`);
      if (c.error === 'AccessDeniedException') bad.push(`the role refuses ${c.op} ${JSON.stringify(c.input).slice(0, 300)}`);
      if (c.write && !/help-desk/.test(JSON.stringify(c.input))) bad.push(`wrote outside the help desk table: ${c.service} ${c.op}`);
      if (c.write && /#MAIL"|MAIL#|EVENT/.test(JSON.stringify(c.input))) bad.push('wrote an email or an event');
    }
    if (r.value?.statusCode >= 400 && r.value.statusCode < 500 && writes(r).some((c) => !c.error)) bad.push(`a refused call wrote: ${writes(r).map((c) => c.op).join(', ')}`);
    const text = String(r.value?.body ?? '');
    for (const re of [HIDDEN_FIELDS, IDS, /sub-\w+|@nh458\.example|TENANT#|ten_[ab]458|MARK-OF-/, new RegExp(PLANT)]) if (re.test(text)) bad.push(`an answer holds ${re.exec(text)![0]}`);
    for (const l of r.lines) {
      if (IDS.test(l.text)) bad.push(`a log line holds a person: ${l.text.slice(0, 200)}`);
      for (const s of ['TENANT#', 'sub-', 'Khumalo', 'Topic ', PLANT, 'bank', ...secret]) if (l.text.toLowerCase().includes(s.toLowerCase())) bad.push(`a log line holds "${s}": ${l.text.slice(0, 200)}`);
    }
  }
  expect([...new Set(bad)], 'what holds for every answer').toEqual([]);
}
/** Runs a story; each step answers what is asked for (200 when nothing is). */
function run(steps: [Step, number?][], desk: Row[] = [], more: Row[] = [], secret: string[] = []): Played[] {
  const r = play(steps.map(([s]) => s), desk, more);
  r.forEach((x, i) => { const [s, want] = steps[i]!; if (s.event && statusOf(x) !== (want ?? 200)) throw new Error(`step ${i + 1} should answer ${want ?? 200}: ${say(x)}\n${x.lines.map((l) => l.text).join('\n').slice(0, 800)}`); });
  always(r, secret);
  return r;
}
const at = (day: string, time: string) => new Date(`${day}T${time}:00+02:00`).toISOString();
const NEXT = at('2027-01-12', '10:00');
const said = (r: Played) => bodyOf(r).messages.map((m: any) => m.words);
const errorOf = (r: Played) => [statusOf(r), bodyOf(r)];
const sorted = (xs: string[]) => [...xs].sort();
const named = (id = 'named-a') => byName(id, LONG_AGO);
const payTo = (...answerers: Topic['answerers']) => topics([topic('letters', { extra_questions: LETTER }), topic('pay', { answerers }), topic('leave', { reply_days: 1 }), topic('hours', { shown: false })]);

test.describe('NH-465 The seven calls (helpDeskMe, once, at 1280)', () => {
  test.describe.configure({ timeout: 300_000 });

  // ================================================================================================ AC-1

  const HEAD_FIELDS = ['pk', 'sk', 'tenant_id', 'question_id', 'asker_id', 'topic_id', 'topic_since', 'topic', 'asked_at', 'changed_at', 'state', 'waiting_since', 'reply_by', 'reply_days', 'hr_last', 'closed_at', 'closed_by', 'source', 'handed_to', 'limit',
    'version', 'hr_pk', 'hr_sk', 'person_pk', 'person_sk', 'day_pk', 'day_sk'];
  const MESSAGE_FIELDS = ['pk', 'sk', 'tenant_id', 'message_id', 'by', 'side', 'at', 'words', 'files', 'extra'];
  const stray = (row: Row, allowed: string[]) => Object.keys(row).filter((k) => !allowed.includes(k));

  test('AC-1 Sending with a topic stores one question and one message, with these fields; nothing typed is on the question row', async () => {
    once();
    const [, r] = run([[form(WHO.sipho)], [send(WHO.sipho, { topic_id: 'letters', extra: LETTER_ANSWERS, words: `  ${WORDS}\n ` }), 201]], [], [], ['home loan', 'Printed']) as [Played, Played];
    const q = bodyOf(r);
    expect(q.id).toMatch(/^q_[a-z0-9]{26}$/);
    expect(heads(r), 'one question').toHaveLength(1);
    const head = headOf(r, q.id)!;
    const letters = TOPICS[0]!;
    expect(head).toMatchObject({
      tenant_id: A, question_id: q.id, asker_id: 'sipho-a', topic_id: 'letters', topic: { id: 'letters', name: 'Topic letters', extra_questions: letters.extra_questions }, asked_at: NOW, topic_since: NOW, changed_at: NOW, waiting_since: NOW, state: 'WAITING',
      reply_by: '2027-01-13', reply_days: 2, hr_last: null, closed_at: null, closed_by: null, source: 'asker', version: 1, hr_pk: pk(A, 'STATE', 'WAITING'), hr_sk: `${NOW}#${q.id}`, person_pk: pk(A, 'ASKER', 'sipho-a'), person_sk: `${NOW}#${q.id}`,
      day_pk: 'DAY#2027-01-13', day_sk: `${A}#${q.id}`,
    });
    expect([head['handed_to'] ?? null, head['limit'] ?? null], 'nobody yet').toEqual([null, null]);
    expect(stray(head, HEAD_FIELDS), 'nothing else on the question row').toEqual([]);
    for (const typed of ['home loan', 'I need', 'Two lines', 'My bank', '2027-01-15']) expect(JSON.stringify(head), `"${typed}" is on the question row`).not.toContain(typed);
    const messages = messagesOf(r, q.id);
    expect(messages, 'one message').toHaveLength(1);
    const m = messages[0]!;
    expect(m).toMatchObject({ tenant_id: A, by: 'sipho-a', side: 'asker', at: NOW, words: WORDS, files: [], extra: LETTER.map((e) => ({ id: e.id, label: e.label, kind: e.kind, value: LETTER_ANSWERS[e.id as keyof typeof LETTER_ANSWERS] })) });
    expect(m.sk).toBe(`MSG#${NOW}#${String(m['message_id'])}`);
    expect(stray(m, MESSAGE_FIELDS), 'nothing else on the message').toEqual([]);
    expect((r.rows ?? []).filter((x) => x.pk === pk(A, 'Q', q.id)), 'these two rows and no other').toHaveLength(2);
    expect(writes(r).map((c) => [c.op, c.input.TransactItems?.length]), 'both in one transaction').toEqual([['TransactWriteItems', 2]]);
    expect(q, 'the answer').toMatchObject({
      title: 'I need a letter for my bank that says I work here.', topic: 'Topic letters', extra: m['extra'], state: 'WAITING', hr_last: null, closed_by: null, asked_at: NOW, changed_at: NOW, reply_by: '2027-01-13', reply_days: 2, version: 1,
      readers: { hr: true, names: [] }, messages: [{ id: m['message_id'], side: 'asker', name: nameOf('sipho-a'), at: NOW, words: WORDS }],
    });
    expect(typeof q.seen, 'the mark for writing back').toBe('string');
  });

  test('AC-1 Sending without a topic; an extra answer left empty is not kept', async () => {
    once();
    const [, a, , b] = run([[form(WHO.sipho)], [send(WHO.sipho), 201], [form(WHO.zodwa)], [send(WHO.zodwa, { topic_id: 'letters', extra: { who: 'Me', when: '2027-02-01', more: '', copies: null } }), 201]]) as [Played, Played, Played, Played];
    const id = bodyOf(a).id;
    expect(headOf(a, id)).toMatchObject({ topic_id: '', topic: null, reply_by: '2027-01-13' });
    expect([bodyOf(a).topic, bodyOf(a).extra], 'no topic').toEqual([null, []]);
    expect(bodyOf(b).extra.map((e: any) => e.id), 'only those answered').toEqual(['who', 'when']);
  });

  // ================================================================================================ AC-2

  test('AC-2 The topic and its extra questions stay as they were, in the question and in the list, after the settings changed', async () => {
    once();
    const changed = [topic('letters', { name: 'Papers', extra_questions: [{ ...LETTER[0]!, label: 'For whom?' }] }), topic('pay')];
    for (const [what, now] of [['renamed, a question changed and others removed', changed], ['hidden', [topic('letters', { name: 'Papers', shown: false })]], ['gone', [topic('pay')]]] as [string, Topic[]][]) {
      const r = run([[form(WHO.sipho)], [send(WHO.sipho, { topic_id: 'letters', extra: LETTER_ANSWERS }), 201], [one(WHO.sipho, undefined, { put: { help_desk: topics(now) } })], [list(WHO.sipho)], [reply(WHO.sipho, { seen: '{{one:seen}}' })]]);
      const [asked, read, line, after] = [r[1]!, r[2]!, r[3]!, r[4]!].map(bodyOf);
      expect.soft([read.topic, read.extra], `${what}: the question`).toEqual(['Topic letters', asked.extra]);
      expect.soft(line.questions[0].topic, `${what}: the list`).toBe('Topic letters');
      expect.soft([after.topic, after.extra], `${what}: after writing back`).toEqual(['Topic letters', asked.extra]);
      expect.soft(headOf(r[4]!, asked.id)!['topic'], `${what}: the row`).toEqual({ id: 'letters', name: 'Topic letters', extra_questions: LETTER });
    }
  });

  // ================================================================================================ AC-3

  const ITEM = item(A, 'i-all');
  test('AC-3 The same request twice, and twice at the same moment, is one question and one count', async () => {
    once();
    const body: Ask = { topic_id: 'letters', extra: LETTER_ANSWERS, after_item: 'i-all' };
    const again = run([[form(WHO.sipho)], [send(WHO.sipho, body), 201], [send(WHO.sipho, body)]], ITEM);
    expect(bodyOf(again[2]!).id, 'twice: the same question').toBe(bodyOf(again[1]!).id);
    expect(writes(again[2]!), 'a repeat writes nothing at all').toEqual([]);
    const both = play([form(WHO.sipho), send(WHO.sipho, body, { cross: send(WHO.sipho, body) })], ITEM);
    always(both);
    const b = both[1]!;
    expect(sorted([String(statusOf(b)), String(statusOf(b.crossed!))]), 'at the same moment: both are told it was sent').toEqual(['200', '201']);
    expect(bodyOf(b).id).toBe(bodyOf(b.crossed!).id);
    for (const r of [again[2]!, b]) expect([heads(r).length, messagesOf(r, bodyOf(r).id).length, counted(r)], 'one question, one message, one count').toEqual([1, 1, 1]);
  });

  test('AC-3 A repeat still works after the settings changed or HR replied, and gives the question as it is now', async () => {
    once();
    const body: Ask = { topic_id: 'letters', extra: LETTER_ANSWERS };
    const r = run([
      [form(WHO.sipho)], [send(WHO.sipho, body), 201], [send(WHO.sipho, body, { put: { help_desk: topics([topic('letters', { shown: false, answerers: [named()] })]) } })],
      [send(WHO.sipho, { ...body, seen: 'something else', after_item: 'i-all' }, { bend: { '{{q:id}}': { state: 'EMPLOYEE', hr_last: 'reply', version: '+1' } } })],
    ], ITEM);
    expect(bodyOf(r[2]!).id).toBe(bodyOf(r[1]!).id);
    expect(bodyOf(r[3]!), 'as it is now').toMatchObject({ id: bodyOf(r[1]!).id, state: 'EMPLOYEE', version: 2 });
    expect([heads(r[3]!).length, counted(r[3]!)], 'a repeat never counts').toEqual([1, 0]);
  });

  test('AC-3 The same request with one thing changed is refused, also at the same moment; another person and company B get their own question', async () => {
    once();
    const body: Ask = { topic_id: 'letters', extra: LETTER_ANSWERS };
    const others: [string, Ask][] = [['other words', { ...body, words: 'Something else' }], ['no topic', {}], ['another topic', { topic_id: 'pay' }], ['one answer changed', { ...body, extra: { ...LETTER_ANSWERS, pay: true } }], ['one answer less', { ...body, extra: { ...LETTER_ANSWERS, how: '' } }]];
    const r = run([[form(WHO.sipho)], [send(WHO.sipho, body), 201], ...others.map(([, o]): [Step, number] => [send(WHO.sipho, o, { as: 'other' }), 409])]);
    const id = bodyOf(r[1]!).id;
    others.forEach(([what], i) => expect.soft(errorOf(r[2 + i]!), what).toEqual([409, { error: 'REQUEST_USED', id }]));
    const last = r.at(-1)!;
    expect([heads(last).length, messagesOf(last, id).map((m) => m['words'])], 'the question is as it was').toEqual([1, [WORDS]]);
    const bare = run([[form(WHO.sipho)], [send(WHO.sipho), 201], [send(WHO.sipho, { topic_id: 'pay' }), 409]]);
    expect(bodyOf(bare[2]!).error, 'only the topic changed').toBe('REQUEST_USED');

    const both = play([form(WHO.sipho), send(WHO.sipho, body, { cross: send(WHO.sipho, others[0]![1]) })]);
    always(both);
    expect(sorted([String(statusOf(both[1]!)), String(statusOf(both[1]!.crossed!))]), 'at the same moment').toEqual(['201', '409']);
    expect(heads(both[1]!)).toHaveLength(1);

    const own = run([[form(WHO.sipho)], [send(WHO.sipho), 201], [form(WHO.zodwa)], [send(WHO.zodwa), 201], [form(WHO.siphoB)], [send(WHO.siphoB), 201]]);
    expect(new Set([1, 3, 5].map((i) => bodyOf(own[i]!).id)).size, 'three questions').toBe(3);
    expect([heads(own[5]!).map((h) => h['asker_id']).sort(), heads(own[5]!, B).map((h) => h['asker_id'])]).toEqual([['sipho-a', 'zodwa-a'], ['sipho-b']]);
  });

  test('AC-3 A write that crosses another one is tried again; a real failure is an error, saves nothing and counts nothing', async () => {
    once();
    const busy = run([[form(WHO.sipho)], [send(WHO.sipho, {}, { fail: { op: 'TransactWriteItems', once: true, reasons: ['TransactionConflict', 'None'] } }), 201]]);
    expect(heads(busy[1]!)).toHaveLength(1);
    const broken = play([form(WHO.sipho), send(WHO.sipho, { after_item: 'i-all' }, { fail: { op: 'TransactWriteItems', name: 'InternalServerError' } })], ITEM);
    expect(brokeDown(broken[1]!), say(broken[1]!)).toBe(true);
    expect([heads(broken[1]!).length, counted(broken[1]!)]).toEqual([0, 0]);
    always(broken);
  });

  // ================================================================================================ AC-4

  const LETTERS: Ask = { topic_id: 'letters', extra: LETTER_ANSWERS };
  const extra = (more: Record<string, unknown>): Ask => ({ topic_id: 'letters', extra: { ...LETTER_ANSWERS, ...more } });
  const REFUSED: [string, Ask, RegExp][] = [
    ['no request id', { request_id: undefined }, /^request_id$/], ['a short request id', { request_id: 'abc-123' }, /^request_id$/], ['a long request id', { request_id: 'a'.repeat(65) }, /^request_id$/], ['a request id with a #', { request_id: 'request#0001' }, /^request_id$/],
    ['no words', { words: undefined }, /^words$/], ['only spaces', { words: ' \n ' }, /^words$/], ['4,001 characters', { words: 'a'.repeat(4001) }, /^words$/], ['a control character', { words: 'Hello\u0000there' }, /^words$/], ['words that are not text', { words: { a: 1 } }, /^words$/],
    ['Something private', { topic_id: 'private' }, /^topic_id$/], ['a hidden topic', { topic_id: 'hours' }, /^topic_id$/], ['an unknown topic', { topic_id: 'nothing' }, /^topic_id$/], ['a topic that is a name of the language', { topic_id: 'constructor' }, /^topic_id$/], ['a topic that is not text', { topic_id: { id: 'pay' } }, /^topic_id$/],
    ['a required answer left out', { topic_id: 'letters', extra: { when: '2027-01-15' } }, /^extra/], ['a required answer of spaces', extra({ who: '  ' }), /^extra/], ['no answers at all', { topic_id: 'letters' }, /^extra/],
    ['a day that does not exist', extra({ when: '2027-02-30' }), /^extra/], ['a date in another form', extra({ when: '15/01/2027' }), /^extra/], ['a number that is not one', extra({ copies: 'two' }), /^extra/], ['a number sent as text', extra({ copies: '2' }), /^extra/], ['a choice that is not there', extra({ how: 'By pigeon' }), /^extra/],
    ['yes or no that is neither', extra({ pay: 'maybe' }), /^extra/], ['yes or no sent as text', extra({ pay: 'true' }), /^extra/], ['a text of 201', extra({ who: 'a'.repeat(201) }), /^extra/], ['a long text of 2,001', extra({ more: 'a'.repeat(2001) }), /^extra/], ['an unknown extra question', extra({ salary: 'x' }), /^extra/],
    ['an extra answer without a topic', { extra: { who: 'Me' } }, /^extra/], ['answers that are a list', { topic_id: 'letters', extra: ['Me'] }, /^extra/],
  ];
  test('AC-4 What cannot be sent is refused with the field, and nothing is written', async () => {
    once();
    const r = play([form(WHO.sipho), ...REFUSED.map(([, b]) => send(WHO.sipho, { ...b, ...(typeof b.topic_id === 'string' && !['letters', ''].includes(b.topic_id) ? { seen: '{{form:none.seen}}' } : typeof b.topic_id === 'object' ? { seen: 'x' } : {}) }))]);
    always(r);
    REFUSED.forEach(([what, , field], i) => {
      const x = r[1 + i]!;
      expect.soft([statusOf(x), bodyOf(x).error], what).toEqual([400, 'INVALID_FIELD']);
      expect.soft(String(bodyOf(x).field), what).toMatch(field);
    });
    expect(heads(r.at(-1)!)).toEqual([]);
    const odd = play([undefined, '', 'not json', '[]', 'null', '"text"', '7'].map((b) => raw(send(WHO.sipho), b)));
    always(odd);
    for (const x of odd) expect.soft(errorOf(x), 'a body that is not an object counts as an empty one').toEqual([400, { error: 'INVALID_FIELD', field: 'request_id' }]);
    // A mark that is not there or not a mark: refused, whichever of the two ways.
    const marks = play([form(WHO.sipho), ...[undefined, null, '', 5, {}].map((seen) => send(WHO.sipho, { seen }))]);
    always(marks);
    for (const x of marks.slice(1)) expect.soft([400, 409], say(x)).toContain(statusOf(x));
    expect(heads(marks.at(-1)!)).toEqual([]);
  });

  test('AC-4 The longest that fits is sent; a company, person, state, date or reader in the body changes nothing', async () => {
    once();
    const forged = { tenant_id: B, company: B, asker_id: 'zodwa-a', person_id: 'zodwa-a', state: 'CLOSED', asked_at: LONG_AGO, topic_since: LONG_AGO, reply_by: '2030-01-01', reply_days: 9, readers: { hr: false, names: [] }, handed_to: 'named-a', limit: [], source: 'hr', version: 9, id: 'q_mine', question_id: 'q_mine', topic: { id: 'x' } };
    const plain = run([[form(WHO.sipho)], [send(WHO.sipho, LETTERS), 201]]);
    const [, r] = run([[form(WHO.sipho)], [send(WHO.sipho, { ...LETTERS, ...forged }), 201]]) as [Played, Played];
    expect(r.rows, 'the same rows as without them').toEqual(plain[1]!.rows);
    const most = run([[form(WHO.sipho)], [send(WHO.sipho, { words: ` ${'a'.repeat(4000)} ` }), 201], [send(WHO.sipho, { request_id: 'r'.repeat(64), ...extra({ who: 'a'.repeat(200), more: 'b'.repeat(2000), when: '2028-02-29', copies: 1.5, how: 'By email', pay: true }) }), 201]]);
    expect(said(most[1]!)[0]).toHaveLength(4000);
    const signs = run([[form(WHO.sipho)], [send(WHO.sipho, { words: '\u{1F600}'.repeat(4000), ...extra({ who: '\u{1F600}'.repeat(200) }) }), 201]]);
    expect([...said(signs[1]!)[0]], 'a picture sign counts as one character').toHaveLength(4000);
    expect(bodyOf(most[2]!).extra.map((e: any) => e.value).slice(2)).toEqual(['2028-02-29', 1.5, 'By email', true]);
  });

  // ================================================================================================ AC-5, AC-5b

  test('AC-5 Only the asker: every other person gets the answer of a missing question on reading, writing back and outcome; the list holds only their own', async () => {
    once();
    const desk = [...payTo(named()), ...made('q-1', { topic: topic('pay'), more: { handed_to: 'handed-a' } }), ...made('q-z', { asker: 'zodwa-a' })];
    const OTHERS = { 'another employee': WHO.zodwa, 'their manager': WHO.manager, HR: WHO.hr, 'an Administrator': WHO.admin, 'HR and Administrator': WHO.hrAdmin, 'the person named': WHO.named, 'the person it was handed to': WHO.handed, 'company B': WHO.siphoB, "company B's HR": WHO.hrB };
    const five = (by: (typeof WHO)['sipho'], id: string): Step[] => [one(by, id), reply(by, { seen: '{{mine:seen}}' }, {}, id), outcome(by, { version: 1 }, {}, id), outcome(by, { outcome: 'not_sorted', words: 'x', seen: '{{mine:seen}}' }, {}, id)];
    for (const [what, by] of Object.entries(OTHERS)) {
      const r = play([one(WHO.sipho, 'q-1', { as: 'mine' }), ...five(by, 'q-1'), ...five(by, 'q-none'), list(by), one(WHO.sipho, 'q-1')], desk);
      always(r);
      const missing = r.slice(5, 9).map(errorOf);
      expect.soft(missing.map(([s]) => s), `${what}: a question that is not there`).toEqual([404, 404, 404, 404]);
      expect.soft(r.slice(1, 5).map(errorOf), `${what}: the same answer for this one`).toEqual(missing);
      expect.soft(bodyOf(r[9]!).questions.map((q: any) => q.id), `${what}: their list`).toEqual(what === 'another employee' ? ['q-z'] : []);
      expect.soft(bodyOf(r[10]!), `${what}: the question is as it was`).toEqual(bodyOf(r[0]!));
    }
    const warm = run([list(WHO.sipho), list(WHO.zodwa), list(WHO.sipho), list(WHO.siphoB), list(WHO.zodwa)].map((s): [Step] => [s]), desk);
    expect(warm.map((r) => bodyOf(r).questions.map((q: any) => q.id)), 'one after the other').toEqual([['q-1'], ['q-z'], ['q-1'], [], ['q-z']]);
  });

  test('AC-5b Company B, straight after A on a warm function: its own topics, readers, reply time, private people, list and messages', async () => {
    once();
    const own = (t: string, word: string, name: string, days: number): Row[] => [
      ...active(t, 'TOPICS', { topics: [topic('pay', { name: `${word} pay`, answerers: [byName(`named-${t === A ? 'a' : 'b'}`, LONG_AGO), byGroup('g-1', LONG_AGO)] })] }), ...groups({ 'g-1': { name: `${word} team`, members: [{ person_id: `member-${t === A ? 'a' : 'b'}`, since: LONG_AGO }] } }, t),
      ...times({ reply_days: days }, t), ...page(`${word} says {days} working days.`, t), ...contacts([{ person_id: `zodwa-${t === A ? 'a' : 'b'}`, job_title: `${word} boss`, phone: name, email: `${word}@example.org`, in_hr: false }], true, t),
      ...made('q-1', { tenant: t, topic: topic('pay', { name: `${word} pay` }), words: `${word} words` }), hrMessage('q-1', at('2027-01-08', '12:00'), 'hr1', t, `${word} answer`),
    ];
    const desk = [...own(A, 'Alphaco', '011 000 0001', 3), ...own(B, 'Bravoco', '011 000 0002', 4)];
    const round = (by: (typeof WHO)['sipho']) => [form(by), privateOnes(by), list(by), one(by, 'q-1'), send(by, { topic_id: 'pay' }), reply(by, { seen: '{{one:seen}}' }, {}, 'q-1')];
    const r = play([...round(WHO.sipho), ...round(WHO.siphoB), ...round(WHO.sipho).slice(0, 4)], desk);
    always(r);
    expect(r.map(statusOf)).toEqual([200, 200, 200, 200, 201, 200, 200, 200, 200, 200, 201, 200, 200, 200, 200, 200]);
    r.forEach((x, i) => {
      const inB = i >= 6 && i < 12;
      expect.soft(String(x.value.body), `call ${i + 1} holds the other company`).not.toMatch(inB ? /Alphaco|011 000 0001|KhumaloNamedA|KhumaloZodwaA/ : /Bravoco|011 000 0002|KhumaloNamedB|KhumaloZodwaB/);
      expect.soft(String(x.value.body), `call ${i + 1} holds its own`).toMatch(inB ? /Bravoco/ : /Alphaco/);
    });
    expect(bodyOf(r[6]!).topics[0].readers, "B's form").toEqual({ hr: true, names: [nameOf('named-b'), 'Bravoco team'] });
    expect(bodyOf(r[10]!).after_send).toBe('Bravoco says four working days.');
  });

  test('AC-5b A row of another company under our own keys, a list row of another asker and a person of B in our settings are not shown', async () => {
    once();
    const wrong = (rows: Row[]) => rows.map((x) => ({ ...x, tenant_id: B }));
    const msg = (id: string, more: Record<string, unknown>): Row => ({ ...hrMessage('q-1', at('2027-01-08', '13:00'), id), ...more });
    const mine = { pk: pk(A, 'Q', 'q-1'), sk: 'ONCE#asker-reply-0001', what: PLANT, expires_at: 1_900_000_000 };
    const desk = [
      ...made('q-1', { topic: topic('pay') }), ...wrong(made('q-stray', { words: 'Bravoco stray' })), ...made('q-z', { asker: 'zodwa-a', words: 'Zodwa asks', more: { person_pk: pk(A, 'ASKER', 'sipho-a') } }), msg('hr-stray', { tenant_id: B, words: 'Bravoco stray' }), { ...mine, tenant_id: B },
      ...payTo(named('named-b'), named('ghost-b'), byGroup('g-1', LONG_AGO), named()), ...groups({ 'g-1': { name: 'Team of B', members: ['namedb', 'member-b', 'ghost-b'].map((person_id) => ({ person_id, since: LONG_AGO })) } }),
    ];
    const ghost = { ...human(B, 'ghost-b'), pk: pk(A, 'PERSON', 'ghost-b') };
    const r = play([list(WHO.sipho), one(WHO.sipho, 'q-1'), form(WHO.sipho), reply(WHO.sipho, { seen: '{{one:seen}}' }, {}, 'q-1'), one(WHO.sipho, 'q-stray')], desk, [ghost]);
    always(r);
    expect(bodyOf(r[0]!).questions.map((q: any) => q.id), 'the list').toEqual(['q-1']);
    expect(said(r[1]!), 'the messages').toEqual(['Words of q-1']);
    expect([bodyOf(r[1]!).readers, bodyOf(r[2]!).topics.find((t: any) => t.id === 'pay').readers], 'a person of B gives no name').toEqual([{ hr: true, names: [nameOf('named-a')] }, { hr: true, names: [nameOf('named-a')] }]);
    // The row of the other company sits on the very key of this reply: never "sent already" for a message that was not saved.
    if (statusOf(r[3]!) === 200) expect(said(r[3]!), 'told it was sent, so it is there').toContain('One more thing.');
    expect(statusOf(r[4]!)).toBe(404);
    const settings = play([form(WHO.sipho), privateOnes(WHO.sipho), form(WHO.sipho, { put: { help_desk: wrong([...times({ reply_days: 9 }), ...page('Bravoco {days}')]) } }), send(WHO.sipho)], [...wrong(active(A, 'TOPICS', { topics: [topic('strange', { name: 'Bravoco topic' })] })), ...wrong(contacts([{ person_id: 'zodwa-a', job_title: 'Bravoco boss', phone: '1', email: null, in_hr: true }], false))]);
    always(settings);
    expect(bodyOf(settings[0]!).topics.map((t: any) => t.id), 'the standard topics').toContain('leave');
    for (const x of settings) expect(String(x.value.body)).not.toContain('Bravoco');
    expect(bodyOf(settings[1]!).people).toEqual([]);
    expect(bodyOf(settings[3]!).reply_days).toBe(2);
  });

  // ================================================================================================ AC-6

  const ASKED = '2027-01-08T08:00:00.000Z';
  const stand = (away: string, person: string, from: string, to: string, since = LONG_AGO): StandIn => ({ away_id: away, person_id: person, from, to, since });
  const team = (name: string, ...ids: (string | [string, string])[]) => ({ name, members: ids.map((i) => (Array.isArray(i) ? { person_id: i[0], since: i[1] } : { person_id: i, since: LONG_AGO })) });
  type Case = { what: string; desk: Row[]; head?: Record<string, unknown>; names: string[]; hr?: boolean; noTopic?: boolean };
  const N = nameOf('named-a');
  const CASES: Case[] = [
    { what: 'nobody named', desk: payTo(), names: [] },
    { what: 'no topic', desk: payTo(named()), names: [], noTopic: true },
    { what: 'a person', desk: payTo(named()), names: [N] },
    { what: 'a person named twice', desk: payTo(named(), named()), names: [N] },
    { what: 'a person of another topic', desk: topics([topic('pay'), topic('leave', { answerers: [named()] })]), names: [] },
    { what: 'a group', desk: [...payTo(byGroup('g', LONG_AGO)), ...groups({ g: team('Payroll', 'member-a', 'named-a') })], names: ['Payroll'] },
    { what: 'a group named twice, and a person', desk: [...payTo(byGroup('g', LONG_AGO), named(), byGroup('g', LONG_AGO)), ...groups({ g: team('Payroll', 'member-a') })], names: [N, 'Payroll'] },
    { what: 'a group with nobody valid but the asker', desk: [...payTo(byGroup('g', LONG_AGO)), ...groups({ g: team('Payroll', 'sipho-a', 'left-a', 'nosignin-a', 'nobody-a') })], names: [] },
    { what: 'a group that is gone', desk: payTo(byGroup('g', LONG_AGO)), names: [] },
    { what: 'a stand-in inside the dates', desk: [...payTo(named('away-a')), ...standIns([stand('away-a', 'standin-a', '2027-01-04', '2027-01-15')])], names: [nameOf('away-a'), nameOf('standin-a')] },
    { what: 'a stand-in on the last day', desk: [...payTo(named('away-a')), ...standIns([stand('away-a', 'standin-a', '2027-01-04', '2027-01-11')])], names: [nameOf('away-a'), nameOf('standin-a')] },
    { what: 'a stand-in before the dates', desk: [...payTo(named('away-a')), ...standIns([stand('away-a', 'standin-a', '2027-01-12', '2027-01-15')])], names: [nameOf('away-a')] },
    { what: 'a stand-in after the dates', desk: [...payTo(named('away-a')), ...standIns([stand('away-a', 'standin-a', '2027-01-04', '2027-01-10')])], names: [nameOf('away-a')] },
    { what: 'a stand-in for a member of a group', desk: [...payTo(byGroup('g', LONG_AGO)), ...groups({ g: team('Payroll', 'away-a') }), ...standIns([stand('away-a', 'standin-a', '2027-01-04', '2027-01-15')])], names: ['Payroll', nameOf('standin-a')] },
    { what: 'a stand-in for the asker', desk: [...payTo(named('sipho-a')), ...standIns([stand('sipho-a', 'standin-a', '2027-01-04', '2027-01-15')])], names: [] },
    { what: 'a stand-in for somebody who left', desk: [...payTo(named('left-a')), ...standIns([stand('left-a', 'standin-a', '2027-01-04', '2027-01-15')])], names: [nameOf('standin-a')] },
    { what: 'a leaver', desk: payTo(named('left-a')), names: [] },
    { what: 'somebody without a sign-in', desk: payTo(named('nosignin-a')), names: [] },
    { what: 'the asker is the one named', desk: payTo(named('sipho-a')), names: [] },
    { what: 'handed to somebody', desk: payTo(named()), head: { handed_to: 'handed-a' }, names: [N, nameOf('handed-a')] },
    { what: 'handed to the person named', desk: payTo(named()), head: { handed_to: 'named-a' }, names: [N] },
    { what: 'handed to somebody who left', desk: payTo(), head: { handed_to: 'left-a' }, names: [] },
    { what: 'limited to two people', desk: payTo(named()), head: { limit: ['hr-a', 'member-a'], handed_to: 'member-a' }, hr: false, names: [nameOf('hr-a'), nameOf('member-a')] },
    { what: 'limited, and somebody on it left', desk: payTo(named()), head: { limit: ['hr-a', 'left-a', 'nosignin-a'] }, hr: false, names: [nameOf('hr-a')] },
    { what: 'limited to nobody that is left', desk: payTo(named()), head: { limit: ['left-a'] }, hr: false, names: [] },
  ];
  const PEOPLE = [WHO.zodwa, WHO.manager, WHO.hr, WHO.named, WHO.away, WHO.standin, WHO.handed, WHO.member, WHO.siphoB];
  /** The names told, against who helpDeskHr really lets in: nobody let in is missing, and nobody else is named. */
  function agrees(what: string, readers: { hr: boolean; names: string[] }, inside: boolean[], payroll: string[]): void {
    PEOPLE.forEach((p, i) => {
      if (p === WHO.siphoB) return void expect.soft(inside[i], `${what}: company B reads it`).toBe(false);
      const told = readers.names.includes(nameOf(p.person!)) || (readers.names.includes('Payroll') && payroll.includes(p.person!)) || (p === WHO.hr && readers.hr);
      expect.soft(told, `${what}: ${p.name} ${inside[i] ? 'can read it and is not told' : 'cannot read it and is told'}`).toBe(inside[i]);
    });
  }

  test('AC-6 Who is told can read it: the readers of a question agree with the rule that lets people in, case by case', async () => {
    once();
    for (const c of CASES) {
      const r = play([one(WHO.sipho, 'q-1'), ...PEOPLE.map((p) => hrSide(p, 'q-1', { quiet: true })), list(WHO.sipho)], [...c.desk, ...made('q-1', { topic: c.noTopic ? null : topic('pay'), at: ASKED, more: { ...c.head } })]);
      always([r[0]!, r.at(-1)!]);
      const { readers } = bodyOf(r[0]!);
      expect.soft({ hr: readers.hr, names: sorted(readers.names) }, c.what).toEqual({ hr: c.hr ?? true, names: sorted(c.names) });
      agrees(c.what, readers, r.slice(1, -1).map(letIn), JSON.stringify(c.desk).includes('member-a') ? ['member-a', 'named-a'].filter((m) => JSON.stringify(c.desk.filter((d) => d.sk.startsWith('GROUPS'))).includes(m)) : ['away-a']);
    }
  });

  test('AC-6 Somebody named after the question came, in each way, is not told and cannot read it; named at the same moment they are and can', async () => {
    once();
    const LATER = '2027-01-08T08:00:00.001Z';
    const ways = (since: string): [string, Row[], string][] => [
      ['a person', payTo(byName('named-a', since)), N],
      ['a group named', [...payTo(byGroup('g', since)), ...groups({ g: team('Payroll', 'named-a') })], 'Payroll'],
      ['a member who joined', [...payTo(byGroup('g', LONG_AGO)), ...groups({ g: team('Payroll', ['named-a', since]) })], 'Payroll'],
      ['a stand-in made', [...payTo(named('left-a')), ...standIns([stand('left-a', 'named-a', '2027-01-04', '2027-01-15', since)])], N],
    ];
    for (const [since, yes] of [[LATER, false], [ASKED, true]] as [string, boolean][]) {
      for (const [what, desk, name] of ways(since)) {
        const r = play([one(WHO.sipho, 'q-1'), hrSide(WHO.named, 'q-1'), form(WHO.sipho)], [...desk, ...made('q-1', { topic: topic('pay'), at: ASKED })]);
        always([r[0]!, r[2]!]);
        expect.soft([bodyOf(r[0]!).readers.names, letIn(r[1]!)], `${what}, ${yes ? 'at the same moment' : 'a moment later'}`).toEqual([yes ? [name] : [], yes]);
        expect.soft(bodyOf(r[2]!).topics.find((t: any) => t.id === 'pay').readers.names, `${what}: a new question goes to them`).toEqual([name]);
      }
    }
    const starts = [...payTo(named('left-a')), ...standIns([stand('left-a', 'named-a', '2027-01-11', '2027-01-15')]), ...made('q-1', { topic: topic('pay'), at: ASKED })];
    const r = play([one(WHO.sipho, 'q-1'), hrSide(WHO.named, 'q-1'), form(WHO.sipho)], starts);
    expect([bodyOf(r[0]!).readers.names, letIn(r[1]!)], 'a stand-in whose days began after the question came').toEqual([[], false]);
    expect(bodyOf(r[2]!).topics.find((t: any) => t.id === 'pay').readers.names).toEqual([N]);
  });

  test('AC-6 The form: the shown topics in the company order, without Something private, each with its own readers and mark; "today" is the South African day', async () => {
    once();
    const desk = [...topics([topic('leave', { answerers: [named('zodwa-a'), named('sipho-a'), named('left-a')] }), topic('hours', { shown: false, answerers: [named()] }), topic('pay', { answerers: [named('away-a')] }), topic('private', { name: 'Something private' }), topic('letters', { extra_questions: LETTER })]), ...standIns([stand('away-a', 'standin-a', '2027-01-12', '2027-01-12')])];
    const f = (now: string) => bodyOf(run([[form(WHO.sipho, { now })]], desk)[0]!);
    const day = f(NOW);
    expect(day.topics.map((t: any) => [t.id, t.name, t.readers, t.extra_questions])).toEqual([['leave', 'Topic leave', { hr: true, names: [nameOf('zodwa-a')] }, []], ['pay', 'Topic pay', { hr: true, names: [nameOf('away-a')] }, []], ['letters', 'Topic letters', { hr: true, names: [] }, LETTER]]);
    expect(day.none.readers).toEqual({ hr: true, names: [] });
    expect(new Set([...day.topics.map((t: any) => t.seen), day.none.seen]).size, 'four marks').toBe(4);
    expect(JSON.stringify(day.topics.map((t: any) => t.seen)), 'a mark tells nothing').not.toMatch(/Khumalo|person|group/i);
    const pay = (x: any) => x.topics.find((t: any) => t.id === 'pay').readers.names;
    expect([at('2027-01-11', '23:59'), at('2027-01-12', '00:01'), at('2027-01-12', '23:59'), at('2027-01-13', '00:01')].map((t) => pay(f(t)).length), 'from midnight to midnight in South Africa').toEqual([1, 2, 2, 1]);
    const chosen = run([[form(WHO.sipho)]], payTo(named('nick-a')), [human(A, 'nick-a', { preferred_name: 'Nick' })])[0]!;
    expect(pay(bodyOf(chosen)), 'the name a person goes by').toEqual(['Nick']);
  });

  test('AC-6 A big group stops at its first valid member, wherever that one is; at most 20 people are read at a time', async () => {
    once();
    const crowd = Array.from({ length: 100 }, (_x, i) => `crowd${i}-a`);
    const askAbout = (first: number) => {
      const people = crowd.map((id, i) => human(A, id, i < first ? { status: 'LEFT' } : {}));
      return run([[one(WHO.sipho, 'q-1')], [form(WHO.sipho)]], [...payTo(byGroup('g', LONG_AGO)), ...groups({ g: { name: 'Payroll', members: ['sipho-a', ...crowd].map((person_id) => ({ person_id, since: LONG_AGO })) } }), ...made('q-1', { topic: topic('pay') })], people);
    };
    const read = (r: Played) => new Set(r.calls.map((c) => /PERSON#(crowd\d+-a)/.exec(JSON.stringify(c.input))?.[1]).filter(Boolean)).size;
    for (const r of askAbout(0)) expect(read(r), 'the first one is valid').toBeLessThanOrEqual(20);
    const far = askAbout(77);
    expect(bodyOf(far[0]!).readers.names, 'the 78th is the first valid one').toEqual(['Payroll']);
    expect(read(far[0]!), 'stops soon after').toBeLessThanOrEqual(98);
    const limit = run([[one(WHO.sipho, 'q-1')]], made('q-1', { more: { limit: crowd } }), crowd.map((id) => human(A, id)))[0]!;
    expect(bodyOf(limit).readers.names).toHaveLength(100);
    expect(Math.max(limit.mostReads, far[0]!.mostReads)).toBeLessThanOrEqual(20);
  });

  // ================================================================================================ AC-7

  const twin = human(A, 'twin-a', { last_name: nameOf('named-a').split(' ')[1] });
  const CHANGES: [string, Row[], Row[], string][] = [
    ['somebody is named', payTo(), payTo(named()), 'pay'], ['nobody is named any more', payTo(named()), payTo(), 'pay'], ['somebody with the same name takes over', payTo(named()), payTo(named('twin-a')), 'pay'],
    ['a group is named', groups({ g: team('Payroll', 'member-a') }), payTo(byGroup('g', LONG_AGO)), 'pay'], ['another group with the same name', [...payTo(byGroup('g', LONG_AGO)), ...groups({ g: team('Payroll', 'member-a'), h: team('Payroll', 'member-a') })], payTo(byGroup('h', LONG_AGO)), 'pay'],
    ['a group gets its first member', [...payTo(byGroup('g', LONG_AGO)), ...groups({ g: team('Payroll') })], groups({ g: team('Payroll', 'member-a') }), 'pay'],
    ['a stand-in', payTo(named('away-a')), standIns([stand('away-a', 'standin-a', '2027-01-04', '2027-01-15')]), 'pay'],
    ['the topic has another name', [], topics([topic('pay', { name: 'Money' })]), 'pay'], ['a label of an extra question', topics([topic('pay', { extra_questions: [{ ...LETTER[1]! }] })]), topics([topic('pay', { extra_questions: [{ ...LETTER[1]!, label: 'What?' }] })]), 'pay'],
    ['the reply time of the company', [], times({ reply_days: 5 }), 'pay'], ['the reply time, no topic', [], times({ reply_days: 5 }), ''], ['the reply time of the topic', [], topics([topic('pay', { reply_days: 4 })]), 'pay'],
  ];
  test('AC-7 Something changed between opening the form and sending: nothing is saved; read again, the second try works', async () => {
    once();
    for (const [what, before, after, topicId] of CHANGES) {
      const r = play([form(WHO.sipho), send(WHO.sipho, { topic_id: topicId }, { put: { help_desk: after } }), form(WHO.sipho), send(WHO.sipho, { topic_id: topicId })], before, [twin]);
      always(r);
      expect.soft(errorOf(r[1]!), what).toEqual([409, { error: 'FORM_CHANGED' }]);
      expect.soft(heads(r[1]!), `${what}: nothing saved`).toEqual([]);
      expect.soft(statusOf(r[3]!), `${what}: the second try`).toBe(201);
    }
    const [f, , g] = run([[form(WHO.sipho)], [form(WHO.zodwa)], [form(WHO.sipho, { now: NEXT })]], payTo(named())) as [Played, Played, Played];
    expect(bodyOf(g), 'nothing changed: the same marks the next day').toEqual(bodyOf(f));
    const mixed = play([form(WHO.sipho), send(WHO.sipho, { topic_id: 'pay', seen: '{{form:none.seen}}' })], payTo(named()));
    expect(errorOf(mixed[1]!), 'the mark of another choice').toEqual([409, { error: 'FORM_CHANGED' }]);
  });

  test('AC-7 A naming saved while the question is being sent gives that person no right to it, and the topic kept is the one that was shown', async () => {
    once();
    const base = payTo(byGroup('g', LONG_AGO));
    const gs = (more: string[] = []) => groups({ g: { name: 'Payroll', members: [{ person_id: 'member-a', since: LONG_AGO }, ...more.map((person_id) => ({ person_id, since: '@now' }))] } });
    const renamed = topics([topic('pay', { name: 'Money', reply_days: 9, answerers: [byGroup('g', LONG_AGO), byName('named-a', '@now')] })]);
    const LAND: [string, string, Row[]][] = [['a person', 'TOPICS#ACTIVE', renamed], ['a member', 'GROUPS#ACTIVE', gs(['named-a'])], ['a stand-in', 'STAND_INS#ACTIVE', standIns([{ ...stand('member-a', 'named-a', '2027-01-04', '2027-01-15'), since: '@now' }])]];
    for (const [what, has, rows] of LAND) {
      const r = play([form(WHO.sipho), send(WHO.sipho, { topic_id: 'pay' }, { after: { has, rows: { help_desk: rows } } }), hrSide(WHO.named), hrSide(WHO.member), one(WHO.sipho)], [...base, ...gs()]);
      always([r[0]!, r[1]!, r[4]!]);
      expect.soft([201, 409], `${what}: ${say(r[1]!)}`).toContain(statusOf(r[1]!));
      if (statusOf(r[1]!) !== 201) { expect.soft(heads(r[1]!)).toEqual([]); continue; }
      expect.soft([letIn(r[2]!), letIn(r[3]!)], `${what}: the new one cannot read it, the one told can`).toEqual([false, true]);
      expect.soft([bodyOf(r[1]!).readers, bodyOf(r[4]!).readers], `${what}: and is not told`).toEqual([{ hr: true, names: ['Payroll'] }, { hr: true, names: ['Payroll'] }]);
      expect.soft([bodyOf(r[1]!).topic, bodyOf(r[1]!).reply_days], `${what}: as it was shown`).toEqual(['Topic pay', 2]);
    }
  });

  test('AC-7 The same for a reply and for an outcome with words, when HR handed the question on, moved its topic or changed a limit', async () => {
    once();
    const desk = [...topics([topic('pay', { answerers: [named()] }), topic('leave', { answerers: [named('zodwa-a')] })]), ...made('q-1', { topic: topic('pay'), state: 'EMPLOYEE' }), hrMessage('q-1', at('2027-01-08', '12:00'))];
    const moves: [string, Record<string, unknown>][] = [['handed on', { handed_to: 'handed-a' }], ['moved to another topic', { topic_id: 'leave' }], ['limited', { limit: ['hr-a'] }], ['a limit lifted', { limit: null }]];
    const acts: [string, Step][] = [['a reply', reply(WHO.sipho, { seen: '{{one:seen}}' }, {}, 'q-1')], ['sorted, with words', outcome(WHO.sipho, { words: 'Thanks', version: 2, seen: '{{one:seen}}' }, {}, 'q-1')], ['not sorted, with words', outcome(WHO.sipho, { outcome: 'not_sorted', words: 'No', seen: '{{one:seen}}' }, {}, 'q-1')]];
    for (const [move, fields] of moves) {
      for (const [what, step] of acts) {
        const from = move === 'a limit lifted' ? desk.map((x) => (x.sk === 'HEAD' ? { ...x, limit: ['hr-a'] } : x)) : desk;
        const r = play([one(WHO.sipho, 'q-1'), { ...step, bend: { 'q-1': { ...fields, version: '+1' } } }], from);
        always(r);
        expect.soft(errorOf(r[1]!), `${what}, ${move}`).toEqual([409, { error: 'FORM_CHANGED' }]);
        expect.soft([headOf(r[1]!, 'q-1')!['state'], messagesOf(r[1]!, 'q-1').length], `${what}, ${move}: nothing saved`).toEqual(['EMPLOYEE', 2]);
      }
    }
    const none = play([{ ...acts[0]![1] }, reply(WHO.sipho, { seen: undefined }, {}, 'q-1'), outcome(WHO.sipho, { words: 'x', version: 1, seen: undefined }, {}, 'q-1')], desk);
    always(none);
    for (const x of none) expect([400, 409], 'without a mark nothing is saved').toContain(statusOf(x));
  });

  // ================================================================================================ AC-8

  const OWN = 'HR answers within {days} working days, by {date}. We said {days}, {date}.';
  type When = [string, string, Partial<{ reply_days: number; working_days: string[] }>, string, string];
  const SIX = { working_days: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] };
  const DATES: When[] = [
    ['Monday plus two', at('2027-01-11', '09:14'), {}, '2027-01-13', 'HR answers within two working days, by Wednesday 13 January. We said two, Wednesday 13 January.'],
    ['Friday plus one', at('2027-01-15', '09:00'), { reply_days: 1 }, '2027-01-18', 'HR answers within one working day, by Monday 18 January. We said one, Monday 18 January.'],
    ['a Saturday plus one', at('2027-01-16', '09:00'), { reply_days: 1 }, '2027-01-18', 'HR answers within one working day, by Monday 18 January. We said one, Monday 18 January.'],
    ['Friday plus one, Monday to Saturday', at('2027-01-15', '09:00'), { reply_days: 1, ...SIX }, '2027-01-16', 'HR answers within one working day, by Saturday 16 January. We said one, Saturday 16 January.'],
    ['Monday 23:30', at('2027-01-11', '23:30'), {}, '2027-01-13', 'HR answers within two working days, by Wednesday 13 January. We said two, Wednesday 13 January.'],
    ['Tuesday 00:30', at('2027-01-12', '00:30'), {}, '2027-01-14', 'HR answers within two working days, by Thursday 14 January. We said two, Thursday 14 January.'],
    ['over New Year, a public holiday counts', at('2026-12-30', '09:00'), { reply_days: 3 }, '2027-01-04', 'HR answers within three working days, by Monday 4 January 2027. We said three, Monday 4 January 2027.'],
    ['ten days', at('2027-01-11', '09:00'), { reply_days: 10 }, '2027-01-25', 'HR answers within ten working days, by Monday 25 January. We said ten, Monday 25 January.'],
    ['eleven days', at('2027-01-11', '09:00'), { reply_days: 11 }, '2027-01-26', 'HR answers within 11 working days, by Tuesday 26 January. We said 11, Tuesday 26 January.'],
  ];
  test('AC-8 The reply date and the sentence: working days of the company, South African days, one day, another year', async () => {
    once();
    for (const [what, now, set, by, words] of DATES) {
      const r = run([[form(WHO.sipho, { now })], [send(WHO.sipho, {}, { now }), 201]], [...times(set as never), ...page(OWN)]);
      const q = bodyOf(r[1]!);
      expect.soft([q.reply_by, headOf(r[1]!, q.id)!['day_pk'], q.after_send], what).toEqual([by, `DAY#${by}`, words]);
    }
    const own = run([[form(WHO.sipho)], [send(WHO.sipho, { topic_id: 'leave' }), 201], [form(WHO.siphoB)], [send(WHO.siphoB), 201]]);
    expect([bodyOf(own[1]!).reply_days, bodyOf(own[1]!).reply_by], 'a topic with its own days').toEqual([1, '2027-01-12']);
    expect(bodyOf(own[1]!).after_send, 'the standard sentence').toMatch(/one working day/);
    expect(bodyOf(own[3]!).after_send).toMatch(/two working days/);
    expect(JSON.stringify([own[1]!.value.body, own[3]!.value.body]), 'no blank is left open').not.toContain('{days}');
  });

  test('AC-8 The sentence shows only while HR is on time: the last day in South Africa, not the day after; the year goes when it is this year', async () => {
    once();
    const now = at('2026-12-30', '09:00');
    const later = (t: string) => one(WHO.sipho, undefined, { now: t });
    const r = run([[form(WHO.sipho, { now })], [send(WHO.sipho, {}, { now }), 201], [later(at('2027-01-04', '23:59'))], [later(at('2027-01-05', '00:01'))], [one(WHO.sipho, undefined, { now: at('2027-01-04', '09:00'), bend: { '{{q:id}}': { state: 'EMPLOYEE' } } })], [one(WHO.sipho, undefined, { bend: { '{{q:id}}': { state: 'CLOSED' } } })]], [...times({ reply_days: 3 }), ...page('By {date}.')]);
    expect(r.slice(1).map((x) => bodyOf(x).after_send)).toEqual(['By Monday 4 January 2027.', 'By Monday 4 January.', null, null, null]);
  });

  // ================================================================================================ AC-9

  const START = at('2027-01-08', '10:00');
  const CHANGED = at('2027-01-11', '08:00');
  const withHr = (m: Made = {}) => made('q-1', { topic: topic('pay'), at: START, ...m });
  const waitingNow = { state: 'WAITING', waiting_since: NEXT, reply_by: '2027-01-14', reply_days: 2, closed_at: null, closed_by: null, hr_pk: pk(A, 'STATE', 'WAITING'), hr_sk: `${NEXT}#q-1`, day_pk: 'DAY#2027-01-14', day_sk: `${A}#q-1` };
  const FIXED = { topic_since: START, asked_at: START, topic_id: 'pay', topic: { id: 'pay', name: 'Topic pay', extra_questions: [] }, asker_id: 'sipho-a', person_pk: pk(A, 'ASKER', 'sipho-a'), person_sk: `${START}#q-1`, source: 'asker' };
  const FROM: [string, Made, Record<string, unknown>][] = [
    ['HR replied', { state: 'EMPLOYEE', changed: CHANGED }, { ...waitingNow, hr_last: 'reply' }],
    ['HR asked for something', { state: 'EMPLOYEE', changed: CHANGED, more: { hr_last: 'ask' } }, { ...waitingNow, hr_last: 'ask' }],
    ['with HR already', {}, { state: 'WAITING', waiting_since: START, reply_by: '2027-01-12', hr_pk: pk(A, 'STATE', 'WAITING'), hr_sk: `${START}#q-1`, day_pk: 'DAY#2027-01-12', closed_at: null, closed_by: null }],
    ['closed by the asker', { state: 'CLOSED', changed: CHANGED }, waitingNow],
    ['closed by HR', { state: 'CLOSED', changed: CHANGED, more: { closed_by: 'hr' } }, waitingNow],
  ];
  test('AC-9 Writing back always ends with HR: a new reply date when it was not with HR, the old one when it was; the topic and its moment never move', async () => {
    once();
    for (const [what, m, want] of FROM) {
      const r = run([[one(WHO.sipho, 'q-1')], [reply(WHO.sipho, { seen: '{{one:seen}}', words: '  One more\nthing. ' }, { now: NEXT }, 'q-1')], [reply(WHO.sipho, { seen: '{{one:seen}}', words: 'And more.', request_id: 'reply-0002' }, { now: at('2027-01-13', '10:00') }, 'q-1')]], withHr(m), [], ['One more']);
      const head = headOf(r[1]!, 'q-1')!;
      expect.soft(head, what).toMatchObject({ ...FIXED, ...want, changed_at: NEXT, version: 2 });
      expect.soft(stray(head, HEAD_FIELDS), what).toEqual([]);
      expect.soft(messagesOf(r[1]!, 'q-1').at(-1), `${what}: the message`).toMatchObject({ side: 'asker', by: 'sipho-a', at: NEXT, words: 'One more\nthing.', files: [], tenant_id: A });
      expect.soft([bodyOf(r[1]!).state, bodyOf(r[1]!).version, said(r[1]!).at(-1)], `${what}: the answer`).toEqual(['WAITING', 2, 'One more\nthing.']);
      const twice = headOf(r[2]!, 'q-1')!;
      expect.soft(['waiting_since', 'reply_by', 'hr_sk', 'day_pk'].map((k) => twice[k]), `${what}: writing again does not push the date`).toEqual(['waiting_since', 'reply_by', 'hr_sk', 'day_pk'].map((k) => head[k]));
    }
    const kept = run([[one(WHO.sipho, 'q-1')], [reply(WHO.sipho, { seen: '{{one:seen}}' }, {}, 'q-1')], [one(WHO.sipho, 'q-1')], [outcome(WHO.sipho, { version: 2 }, {}, 'q-1')]], withHr({ more: { limit: ['hr-a'], handed_to: 'hr-a', planted_by_a_later_card: 'kept' } }));
    for (const x of [kept[1]!, kept[3]!]) expect(headOf(x, 'q-1'), 'only the fields that change are written, never the whole row').toMatchObject({ limit: ['hr-a'], handed_to: 'hr-a', planted_by_a_later_card: 'kept' });
  });

  const hrReplied = (m: Made = {}, more: Record<string, unknown> = {}): Row[] => [withHr({ ...m, state: 'EMPLOYEE', changed: NEXT, more: { ...m.more, version: 2, ...more } })[0]!, hrMessage('q-1', NEXT)];
  test('AC-9 At the same moment: a reply of HR is kept too, a handover stops the message, a conflict is read again and not thrown', async () => {
    once();
    const back = (more: Partial<Step>) => [one(WHO.sipho, 'q-1'), reply(WHO.sipho, { seen: '{{one:seen}}' }, { now: at('2027-01-12', '10:01'), ...more }, 'q-1')];
    const together = play(back({ land: { help_desk: hrReplied() } }), withHr());
    always(together);
    expect(statusOf(together[1]!), say(together[1]!)).toBe(200);
    expect(said(together[1]!), "HR's words and theirs").toEqual(['Words of q-1', HR_WORDS, 'One more thing.']);
    expect(headOf(together[1]!, 'q-1'), 'it waits for HR again, from now').toMatchObject({ state: 'WAITING', hr_last: 'reply', version: 3, waiting_since: at('2027-01-12', '10:01'), reply_by: '2027-01-14' });
    const handed = play(back({ land: { help_desk: hrReplied({}, { handed_to: 'handed-a' }) } }), withHr());
    always(handed);
    expect(errorOf(handed[1]!), 'handed on at that moment').toEqual([409, { error: 'FORM_CHANGED' }]);
    expect(messagesOf(handed[1]!, 'q-1').map((m) => m['side'])).toEqual(['asker', 'hr']);
    for (const reasons of [['TransactionConflict'], ['None', 'TransactionConflict'], ['ConditionalCheckFailed', 'TransactionConflict']]) {
      const c = play(back({ fail: { op: 'TransactWriteItems', once: true, reasons } }), withHr());
      always(c);
      expect.soft([statusOf(c[1]!), messagesOf(c[1]!, 'q-1').length], `${reasons.join(', ')}: saved once`).toEqual([200, 2]);
    }
    const never = play(back({ fail: { op: 'TransactWriteItems', reasons: ['TransactionConflict'] } }), withHr());
    always(never);
    expect(errorOf(never[1]!), 'after three tries').toEqual([409, { error: 'STALE_VERSION' }]);
    expect(writes(never[1]!).length).toBeLessThanOrEqual(4);
    const broken = play(back({ fail: { op: 'TransactWriteItems', name: 'InternalServerError' } }), withHr());
    expect(brokeDown(broken[1]!), 'a real failure is not called a change').toBe(true);
  });

  const BAD_REPLY: [string, Record<string, unknown>, string][] = [['no request id', { request_id: undefined }, 'request_id'], ['a bad request id', { request_id: 'no spaces allowed' }, 'request_id'], ['no words', { words: undefined }, 'words'], ['spaces', { words: '  ' }, 'words'], ['4,001', { words: 'a'.repeat(4001) }, 'words'], ['a control character', { words: 'a\u0007b' }, 'words']];
  const BAD_OUTCOME: [string, Record<string, unknown>, string][] = [['no request id', { request_id: undefined }, 'request_id'], ['no outcome', { outcome: undefined }, 'outcome'], ['another outcome', { outcome: 'closed' }, 'outcome'], ['an outcome of the language', { outcome: 'constructor' }, 'outcome'], ['4,001', { words: 'a'.repeat(4001) }, 'words'], ['sorted without a version', { version: undefined }, 'version'], ['a version that is text', { version: '1' }, 'version']];
  test('AC-9, AC-10 A reply or an outcome that cannot be sent is refused with the field; what is forged in the body changes nothing', async () => {
    once();
    const r = play([one(WHO.sipho, 'q-1'), ...BAD_REPLY.map(([, b]) => reply(WHO.sipho, { seen: '{{one:seen}}', ...b }, {}, 'q-1')), ...BAD_OUTCOME.map(([, b]) => outcome(WHO.sipho, { version: 1, seen: '{{one:seen}}', ...b }, {}, 'q-1'))], withHr());
    always(r);
    [...BAD_REPLY, ...BAD_OUTCOME].forEach(([what, , field], i) => expect.soft(errorOf(r[1 + i]!), what).toEqual([400, { error: 'INVALID_FIELD', field }]));
    expect(headOf(r.at(-1)!, 'q-1')!['version']).toBe(1);
    const forged = { tenant_id: B, state: 'CLOSED', side: 'hr', by: 'hr-a', by_name: 'HR', at: LONG_AGO, handed_to: 'named-a', limit: [], topic_id: 'leave', reply_by: '2030-01-01', closed_by: 'hr', extra: { who: 'x' }, id: 'q-2' };
    const story = (more: Record<string, unknown>) => run([[one(WHO.sipho, 'q-1')], [reply(WHO.sipho, { seen: '{{one:seen}}', ...more }, {}, 'q-1')], [outcome(WHO.sipho, { ...more, version: 2 }, {}, 'q-1')]], withHr())[2]!;
    const tidy = (x: Played) => (x.rows ?? []).filter((y) => !y.sk.startsWith('ONCE#'));
    expect(tidy(story(forged))).toEqual(tidy(story({})));
  });

  test('AC-9, AC-10 A repeat of a reply or an outcome writes nothing; other content under the same request is refused; two at the same moment are one', async () => {
    once();
    const seen = '{{one:seen}}';
    const acts: [string, Step, Step[]][] = [
      ['a reply', reply(WHO.sipho, { seen }, {}, 'q-1'), [reply(WHO.sipho, { seen, words: 'Other' }, {}, 'q-1'), outcome(WHO.sipho, { request_id: 'reply-0001', outcome: 'not_sorted', words: 'One more thing.', seen }, {}, 'q-1')]],
      ['sorted, with words', outcome(WHO.sipho, { words: 'Thanks', version: 1, seen }, {}, 'q-1'), [outcome(WHO.sipho, { words: 'Other', version: 1, seen }, {}, 'q-1'), outcome(WHO.sipho, { outcome: 'not_sorted', words: 'Thanks', seen }, {}, 'q-1')]],
      ['sorted', outcome(WHO.sipho, { version: 1 }, {}, 'q-1'), [outcome(WHO.sipho, { outcome: 'not_sorted' }, {}, 'q-1')]],
      ['not sorted, with words', outcome(WHO.sipho, { outcome: 'not_sorted', words: 'No', seen }, {}, 'q-1'), [outcome(WHO.sipho, { outcome: 'not_sorted', words: 'Other', seen }, {}, 'q-1')]],
    ];
    const start = withHr({ state: 'EMPLOYEE' });
    for (const [what, step, others] of acts) {
      // HR hands the question on after it was sent: the repeat is still answered before anything else is judged.
      const r = play([one(WHO.sipho, 'q-1'), step, step, { ...step, bend: { 'q-1': { handed_to: 'handed-a', version: '+1' } } }, ...others], start);
      always(r);
      const messages = messagesOf(r[1]!, 'q-1').length;
      expect.soft(r.slice(1, 4).map(statusOf), `${what}: sent three times`).toEqual([200, 200, 200]);
      expect.soft([writes(r[2]!).length, writes(r[3]!).length], `${what}: a repeat writes nothing`).toEqual([0, 0]);
      for (const [i] of others.entries()) expect.soft([statusOf(r[4 + i]!), bodyOf(r[4 + i]!).error], `${what}: other content`).toEqual([409, 'REQUEST_USED']);
      expect.soft(messagesOf(r.at(-1)!, 'q-1').length, `${what}: no second message`).toBe(messages);
      const row = (r[1]!.rows ?? []).filter((x) => x.sk.startsWith('ONCE#'));
      expect.soft(row.map((x) => [x.pk, x['tenant_id']]), `${what}: "sent already"`).toEqual([[pk(A, 'Q', 'q-1'), A]]);
      expect.soft(Math.abs(Number(row[0]?.['expires_at']) - (Date.parse(NOW) / 1000 + 86_400)), `${what}: for one day`).toBeLessThanOrEqual(60);
      expect.soft(JSON.stringify(row), `${what}: no words in it`).not.toMatch(/Thanks|One more|"No"/);
      const both = play([one(WHO.sipho, 'q-1'), { ...step, cross: step }], start);
      always(both);
      expect.soft([statusOf(both[1]!), statusOf(both[1]!.crossed!), messagesOf(both[1]!, 'q-1').length, headOf(both[1]!, 'q-1')!['version']], `${what}: at the same moment`).toEqual([200, 200, messages, 2]);
    }
    const mine = play([one(WHO.sipho, 'q-1'), acts[0]![1], one(WHO.sipho, 'q-2'), reply(WHO.sipho, { seen }, {}, 'q-2')], [...start, ...made('q-2')]);
    expect(messagesOf(mine[3]!, 'q-2'), 'the same request id on another question is another message').toHaveLength(2);
  });

  // ================================================================================================ AC-10

  test('AC-10 "Yes, sorted" closes it, with or without words; "Not sorted" puts it back with HR, also when HR closed it', async () => {
    once();
    const seen = '{{one:seen}}';
    for (const [what, m] of [['HR replied', { state: 'EMPLOYEE' }], ['with HR', {}], ['closed by HR', { state: 'CLOSED', more: { closed_by: 'hr' } }]] as [string, Made][]) {
      for (const words of ['', 'Thank you']) {
        const r = run([[one(WHO.sipho, 'q-1')], [outcome(WHO.sipho, { version: '{{one:version}}', ...(words ? { words, seen } : {}) }, { now: NEXT }, 'q-1')], [list(WHO.sipho)]], withHr(m));
        const head = headOf(r[1]!, 'q-1')!;
        expect.soft(head, what).toMatchObject({ ...FIXED, state: 'CLOSED', closed_by: 'asker', closed_at: NEXT, changed_at: NEXT, version: 2, hr_pk: pk(A, 'STATE', 'CLOSED'), hr_sk: `${NEXT}#q-1` });
        expect.soft([head['day_pk'], head['day_sk']], `${what}: out of the day list`).toEqual([undefined, undefined]);
        expect.soft(messagesOf(r[1]!, 'q-1').slice(1).map((x) => [x['words'], x['side']]), what).toEqual(words ? [[words, 'asker']] : []);
        expect.soft(bodyOf(r[2]!).questions[0], what).toMatchObject({ state: 'CLOSED', closed_by: 'asker', changed_at: NEXT });
      }
    }
    for (const [what, m] of [['HR replied', { state: 'EMPLOYEE' }], ['closed by HR', { state: 'CLOSED', more: { closed_by: 'hr' } }], ['closed by the asker', { state: 'CLOSED' }]] as [string, Made][]) {
      for (const words of ['', 'Still nothing']) {
        const r = run([[one(WHO.sipho, 'q-1')], [outcome(WHO.sipho, { outcome: 'not_sorted', version: undefined, ...(words ? { words, seen } : {}) }, { now: NEXT }, 'q-1')]], withHr(m));
        expect.soft(headOf(r[1]!, 'q-1'), `not sorted, ${what}`).toMatchObject({ ...FIXED, ...waitingNow, version: 2, changed_at: NEXT });
        expect.soft(messagesOf(r[1]!, 'q-1')).toHaveLength(words ? 2 : 1);
      }
    }
  });

  test('AC-10 Nobody closes over a reply they have not read, also at the same moment; what is so already is answered 200 and not written', async () => {
    once();
    for (const words of ['', 'Thank you']) {
      const body = { version: 1, ...(words ? { words, seen: '{{one:seen}}' } : {}) };
      const newer = play([one(WHO.sipho, 'q-1'), outcome(WHO.sipho, body, { put: { help_desk: hrReplied() } }, 'q-1')], withHr({ state: 'EMPLOYEE' }));
      const same = play([one(WHO.sipho, 'q-1'), outcome(WHO.sipho, body, { land: { help_desk: hrReplied() } }, 'q-1')], withHr({ state: 'EMPLOYEE' }));
      for (const [what, r] of [['before', newer], ['at the same moment', same]] as [string, Played[]][]) {
        always(r);
        expect.soft(errorOf(r[1]!), `a reply of HR ${what}`).toEqual([409, { error: 'STALE_VERSION' }]);
        expect.soft([headOf(r[1]!, 'q-1')!['state'], messagesOf(r[1]!, 'q-1').length], `${what}: not closed`).toEqual(['EMPLOYEE', 2]);
      }
    }
    const done = play([outcome(WHO.sipho, { version: 1, request_id: 'outcome-0002' }, {}, 'q-1'), outcome(WHO.sipho, { version: 7, request_id: 'outcome-0003' }, {}, 'q-1')], withHr({ state: 'CLOSED' }));
    const still = play([outcome(WHO.sipho, { outcome: 'not_sorted' }, {}, 'q-1')], withHr());
    for (const r of [...done, ...still]) expect.soft([statusOf(r), writes(r).length], say(r)).toEqual([200, 0]);
    always([...done, ...still]);
    const words = run([[one(WHO.sipho, 'q-1')], [outcome(WHO.sipho, { version: 1, words: 'Thank you', seen: '{{one:seen}}' }, {}, 'q-1')], [one(WHO.sipho, 'q-1')], [outcome(WHO.sipho, { outcome: 'not_sorted', words: 'Wait', request_id: 'outcome-0002', seen: '{{one:seen}}' }, { now: NEXT }, 'q-1')], [outcome(WHO.sipho, { outcome: 'not_sorted', words: 'And', request_id: 'outcome-0003', seen: '{{one:seen}}' }, { now: at('2027-01-12', '10:01') }, 'q-1')]], withHr({ state: 'CLOSED' }));
    expect(said(words[4]!), 'typed words are never lost, whatever the state').toEqual(['Words of q-1', 'Thank you', 'Wait', 'And']);
  });

  // ================================================================================================ AC-11, AC-12

  test('AC-11 Nothing of HR is in an answer: notes, who opened it, a limit, a handover, ids and keys, with all of those planted', async () => {
    once();
    const at1 = at('2027-01-08', '12:00');
    const planted: Row[] = [
      ...payTo({ ...named(), planted: PLANT } as never), { ...times({})[0]!, planted: PLANT }, ...contacts([{ person_id: 'zodwa-a', job_title: 'Owner', phone: null, email: null, in_hr: false, planted: PLANT }]),
      ...made('q-1', { topic: topic('pay'), state: 'EMPLOYEE', more: { limit: ['hr-a', 'member-a'], handed_to: 'member-a', planted: PLANT, note: PLANT } }), { ...hrMessage('q-1', at1), planted: PLANT, note: PLANT, files: [PLANT] },
      { pk: pk(A, 'QHR', 'q-1'), sk: `NOTE#${at1}#n1`, tenant_id: A, words: PLANT, by: 'hr-a' }, { pk: pk(A, 'QHR', 'q-1'), sk: 'OPEN#hr-a#2027-01-08', tenant_id: A, person_id: 'hr-a', planted: PLANT }, { pk: pk(A, 'Q', 'q-1'), sk: 'FILE#f1', tenant_id: A, name: PLANT },
      { pk: pk(A, 'Q', 'q-1'), sk: 'ONCE#hr-1', tenant_id: A, what: PLANT },
    ];
    const r = run([[form(WHO.sipho)], [send(WHO.sipho, { topic_id: 'pay' }), 201], [list(WHO.sipho)], [one(WHO.sipho, 'q-1')], [reply(WHO.sipho, { seen: '{{one:seen}}' }, {}, 'q-1')], [outcome(WHO.sipho, { version: 2 }, {}, 'q-1')], [privateOnes(WHO.sipho)]], planted);
    expect(bodyOf(r[3]!).messages.map(({ files = [], ...m }: Record<string, unknown>) => { expect(files, 'child lock nh-465.2: from HD-11 on, the files of a message, none here').toEqual([]); return m; }), 'the messages').toEqual([{ id: 'm1', side: 'asker', name: nameOf('sipho-a'), at: '2027-01-08T08:00:00.000Z', words: 'Words of q-1' }, { id: 'hr1', side: 'hr', name: 'Lerato Mokoena', at: at1, words: HR_WORDS }]);
    for (const x of r) for (const c of x.calls) expect(JSON.stringify(c.input), 'the notes of HR are not even asked for').not.toContain('#QHR#');
  });

  test('AC-12 The private page: the people of the setting with a fresh name, at most two; a leaver left out; nothing written, counted or logged', async () => {
    once();
    const c = (id: string, more: Record<string, unknown> = {}) => ({ person_id: id, job_title: 'Owner', phone: '011 555 0100', email: 'lerato@example.org', in_hr: false, ...more });
    const get = (rows: Row[], more: Row[] = []) => { const [r] = run([[privateOnes(WHO.sipho)]], rows, more) as [Played]; expect(writes(r), 'nothing is written').toEqual([]); expect(r.lines, 'nothing is logged').toEqual([]); return bodyOf(r); };
    const ccma = { kind: 'ccma' };
    const shown = (id: string, more: Record<string, unknown> = {}) => ({ name: nameOf(id), job_title: 'Owner', phone: '011 555 0100', email: 'lerato@example.org', in_hr: false, ...more });
    expect(get(contacts([c('zodwa-a'), c('hr-a', { in_hr: true, phone: '', email: '' })]))).toEqual({ people: [shown('zodwa-a'), shown('hr-a', { in_hr: true, phone: null, email: null })], outside: ccma });
    expect(get(contacts([c('hr-a'), c('zodwa-a')])).people.map((p: any) => p.name), 'in the order of the company').toEqual([nameOf('hr-a'), nameOf('zodwa-a')]);
    expect(get(contacts([c('left-a'), c('zodwa-a')], false)), 'a leaver, no outside route').toEqual({ people: [shown('zodwa-a')], outside: null });
    expect(get(contacts([c('gone-a')]), [human(A, 'gone-a', { status: 'WITHDRAWN' })]).people, 'withdrawn').toEqual([]);
    expect(get(contacts([], true)), 'nobody named').toEqual({ people: [], outside: ccma });
    expect(get(contacts([c('named-b'), c('nosignin-a', { phone: undefined })])).people, 'a person of B; one without a sign-in, no phone').toEqual([shown('nosignin-a', { phone: null })]);
    expect(get([]).people, 'nothing saved').toEqual([]);
    for (const by of [WHO.manager, WHO.hr, WHO.admin]) expect(statusOf(play([privateOnes(by)])[0]!), `${by.name} may open it`).toBe(200);
    const [bad] = play([privateOnes(WHO.sipho, { fail: { op: 'GetItem', has: 'PRIVATE' } })], contacts([c('zodwa-a')]));
    expect(brokeDown(bad!)).toBe(true);
    always([bad!], ['Owner', '011 555']);
    const [person] = play([privateOnes(WHO.sipho, { fail: { op: 'Query', has: 'PERSON#zodwa-a' } })], contacts([c('zodwa-a')]));
    expect(brokeDown(person!), 'a person that cannot be read is not left out quietly').toBe(true);
    always([person!]);
  });

  // ================================================================================================ AC-13, AC-14, AC-15

  test('AC-13 A question after reading an answer counts once, for an answer this person may see; never for HR or an Administrator; a failed count still sends', async () => {
    once();
    const month: Row = { pk: pk(A, 'STATS'), sk: 'MONTH#2027-01', tenant_id: A, searched: 5, asked_after: 3 };
    const desk = [month, ...item(A, 'i-all'), ...item(A, 'i-own', 'PUBLISHED', { kind: 'department', department: 'Packing' }), ...item(A, 'i-dept', 'PUBLISHED', { kind: 'department', department: 'Office' }), ...item(A, 'i-hr', 'PUBLISHED', { kind: 'hr' }), ...item(A, 'i-draft', 'DRAFT'), ...item(A, 'i-off', 'OFF'), ...item(B, 'i-b')];
    const count = (by: (typeof WHO)['sipho'], after_item: unknown, more: Partial<Step> = {}) => { const r = run([[form(by, more.now ? { now: more.now } : {})], [send(by, { after_item }, more), 201]], desk)[1]!; return [counted(r), Number((r.rows ?? []).find((x) => x.sk === 'MONTH#2027-01' && x.pk === month.pk)!['searched'])]; };
    expect(count(WHO.sipho, 'i-all'), 'an answer for everybody').toEqual([4, 5]);
    expect(count(WHO.sipho, 'i-own'), 'their own department').toEqual([4, 5]);
    for (const id of ['i-dept', 'i-hr', 'i-draft', 'i-off', 'i-b', 'i-none', '', null, 7, { a: 1 }, 'x#y', 'a'.repeat(200)]) expect.soft(count(WHO.sipho, id), JSON.stringify(id).slice(0, 20)).toEqual([3, 5]);
    for (const by of [WHO.hr, WHO.admin, WHO.hrAdmin]) expect.soft(count(by, 'i-all'), by.name).toEqual([3, 5]);
    const feb = run([[form(WHO.sipho, { now: at('2027-02-01', '00:30') })], [send(WHO.sipho, { after_item: 'i-all' }, { now: at('2027-02-01', '00:30') }), 201]], desk)[1]!;
    expect([counted(feb), counted(feb, A, '2027-02')], 'the South African month').toEqual([3, 1]);
    expect((feb.rows ?? []).find((x) => x.sk === 'MONTH#2027-02')!['tenant_id']).toBe(A);
    for (const fail of [{ op: 'UpdateItem', has: 'MONTH#' }, { op: 'GetItem', has: 'ITEM#i-all' }]) {
      const r = run([[form(WHO.sipho)], [send(WHO.sipho, { after_item: 'i-all' }, { fail }), 201]], desk, [], ['home loan'])[1]!;
      expect([heads(r).length, counted(r)], 'the question is sent').toEqual([1, 3]);
      expect(r.lines.filter((l) => /ERROR|WARN/.test(l.text)), 'one line says so').toHaveLength(1);
    }
  });

  test('AC-14 The three calls that write leave one log line each, with the company, the question and its state, and nothing else', async () => {
    once();
    const r = run([[form(WHO.sipho)], [send(WHO.sipho, { topic_id: 'letters', extra: LETTER_ANSWERS, words: 'Kingfisher question' }), 201], [one(WHO.sipho)], [list(WHO.sipho)], [reply(WHO.sipho, { words: 'Kingfisher reply' })], [outcome(WHO.sipho, { version: 2 })]], payTo(named()), [], ['kingfisher', 'home loan', 'Printed', 'Payroll', 'request-0001']);
    const id = bodyOf(r[1]!).id;
    const lines = r.map((x) => x.lines.map((l) => l.text));
    const NAMES: Record<number, [string, string]> = { 1: ['QUESTION_ASKED', 'WAITING'], 4: ['QUESTION_REPLIED', 'WAITING'], 5: ['QUESTION_OUTCOME', 'CLOSED'] };
    lines.forEach((ls, i) => {
      const want = NAMES[i];
      expect.soft(ls.length, `call ${i + 1}: ${ls.join(' | ')}`).toBe(want ? 1 : 0);
      for (const part of want ? [...want, A, id] : []) expect.soft(ls[0], `call ${i + 1}`).toContain(part);
    });
    const kinds = new Set((r.at(-1)!.rows ?? []).filter((x) => !x.pk.endsWith('#SETTINGS')).map((x) => x.sk.split('#')[0]));
    expect([...kinds].sort(), 'no email and no event is stored').toEqual(['HEAD', 'MSG', 'ONCE']);
  });

  test("AC-15 HD-01's older questions and messages read without a crash, and can be written back to", async () => {
    once();
    const old = oldQuestion(A, 'q-old', { asker: 'sipho-a' }).map((r) => ({ ...r, note_of_test: undefined, ...(r.sk.startsWith('MSG#') ? { words: undefined, text: 'Seeded text' } : {}), ...(r.sk.startsWith('NOTE#') ? { words: 'x' } : {}) }));
    const bare: Row = { pk: pk(A, 'Q', 'q-bare'), sk: 'HEAD', tenant_id: A, question_id: 'q-bare', asker_id: 'sipho-a', topic_id: '', topic_since: LONG_AGO, state: 'WAITING', version: 1, person_pk: pk(A, 'ASKER', 'sipho-a'), person_sk: `${LONG_AGO}#q-bare` };
    const r = run([[list(WHO.sipho)], [one(WHO.sipho, 'q-old')], [one(WHO.sipho, 'q-bare')], [reply(WHO.sipho, { seen: '{{one:seen}}' }, {}, 'q-bare')]], [...old, bare] as Row[]);
    expect(sorted(bodyOf(r[0]!).questions.map((q: any) => q.id))).toEqual(['q-bare', 'q-old']);
    expect([bodyOf(r[1]!).title, bodyOf(r[1]!).messages[0].words, bodyOf(r[1]!).topic, bodyOf(r[1]!).after_send], 'missing words are empty').toEqual(['', '', null, null]);
    expect(bodyOf(r[2]!), 'missing moments are nothing').toMatchObject({ asked_at: null, changed_at: null, reply_by: null, messages: [], extra: [] });
    expect(said(r[3]!)).toEqual(['One more thing.']);
  });

  // ================================================================================================ AC-18, the server half

  test('AC-18 My questions: open ones first, the newest change on top, over many pages; 200 at most and "more"; a failed read is an error, never an empty list', async () => {
    once();
    const day = (i: number) => new Date(Date.parse('2026-01-01T08:00:00.000Z') + i * 3600_000).toISOString();
    const some = [...made('q-a', { at: day(1), changed: day(50), state: 'EMPLOYEE' }), ...made('q-b', { at: day(2), topic: topic('pay') }), ...made('q-c', { at: day(3), changed: day(90), state: 'CLOSED' }), ...made('q-d', { at: day(4) }), ...made('q-e', { at: day(5), changed: day(60), state: 'CLOSED', more: { closed_by: 'hr' } })];
    const [few, wait] = run([[list(WHO.sipho)], [list(WHO.sipho, { pageSize: 1 })]], some) as [Played, Played];
    expect(bodyOf(few).questions.map((q: any) => q.id)).toEqual(['q-a', 'q-d', 'q-b', 'q-c', 'q-e']);
    expect(bodyOf(wait), 'page by page the same').toEqual(bodyOf(few));
    expect(bodyOf(few).more).toBe(false);
    expect(bodyOf(few).questions[2]).toMatchObject({ id: 'q-b', title: 'Words of q-b', topic: 'Topic pay', state: 'WAITING', hr_last: null, closed_by: null, asked_at: day(2), changed_at: day(2) });
    const many = (n: number) => Array.from({ length: n }, (_x, i) => made(`q-${String(i).padStart(3, '0')}`, { at: day(i) })).flat();
    const [all] = run([[list(WHO.sipho, { pageSize: 60, quiet: true })]], many(201)) as [Played];
    expect([bodyOf(all).questions.length, bodyOf(all).more, bodyOf(all).questions.at(-1).id], 'the oldest one is left out').toEqual([200, true, 'q-001']);
    expect(all.mostReads, 'the first messages are read ten at a time').toBeLessThanOrEqual(12);
    const [exact] = run([[list(WHO.sipho, { pageSize: 60, quiet: true })]], many(200)) as [Played];
    expect([bodyOf(exact).questions.length, bodyOf(exact).more]).toEqual([200, false]);
    for (const fail of [{ op: 'Query', has: '#ASKER#', once: true }, { op: 'Query', has: '#Q#q-b', once: true }]) {
      const [bad] = play([list(WHO.sipho, { fail })], some);
      expect.soft(brokeDown(bad!), JSON.stringify(fail)).toBe(true);
      always([bad!]);
    }
  });

  test('AC-18, AC-19 The title is the first line with words, at most 60 characters cut at a space; all messages of a long question come, in order', async () => {
    once();
    const TITLES: [string, string][] = [
      ['\n  \n  My   leave\tdays \nSecond line', 'My leave days'], ['a'.repeat(60), 'a'.repeat(60)], [`${'b'.repeat(40)} ${'c'.repeat(30)}`, `${'b'.repeat(40)}\u2026`], ['d'.repeat(80), `${'d'.repeat(59)}\u2026`], [`${'e'.repeat(30)} ${'f'.repeat(30)}`, `${'e'.repeat(30)}\u2026`],
      ['Can I take two days off in March for the wedding of my sister in Durban?', 'Can I take two days off in March for the wedding of my\u2026'],
    ];
    const rows = TITLES.flatMap(([words], i) => made(`q-${i}`, { words }));
    const r = run([[list(WHO.sipho)], ...TITLES.map((_t, i): [Step] => [one(WHO.sipho, `q-${i}`)])], rows);
    TITLES.forEach(([, want], i) => {
      expect.soft(bodyOf(r[0]!).questions.find((q: any) => q.id === `q-${i}`).title).toBe(want);
      expect.soft(bodyOf(r[1 + i]!).title).toBe(want);
    });
    const talk = Array.from({ length: 25 }, (_x, i) => hrMessage('q-1', new Date(Date.parse(START) + (i + 1) * 60_000).toISOString(), `m${99 - i}`, A, `Answer ${i}`));
    const [long] = run([[one(WHO.sipho, 'q-1', { pageSize: 7 })]], [...withHr(), ...talk]) as [Played];
    expect(said(long)).toEqual(['Words of q-1', ...talk.map((_t, i) => `Answer ${i}`)]);
    const [bad] = play([one(WHO.sipho, 'q-1', { pageSize: 7, fail: { op: 'Query', has: '#Q#q-1', skip: 1, once: true } })], [...withHr(), ...talk]);
    expect(brokeDown(bad!), 'a page that fails is not a shorter question').toBe(true);
  });

  // ================================================================================================ added after the lock check, round 1

  test('AC-6 Two groups named for one topic are both told', async () => {
    once();
    const desk = [...payTo(byGroup('g', LONG_AGO), byGroup('h', LONG_AGO)), ...groups({ g: team('Payroll', 'member-a'), h: team('Benefits', 'zodwa-a') }), ...made('q-1', { topic: topic('pay'), at: ASKED })];
    const r = play([one(WHO.sipho, 'q-1'), hrSide(WHO.zodwa, 'q-1'), form(WHO.sipho)], desk);
    expect(letIn(r[1]!), 'the member of the second group can read it').toBe(true);
    expect(sorted(bodyOf(r[0]!).readers.names)).toEqual(['Benefits', 'Payroll']);
    expect(sorted(bodyOf(r[2]!).topics.find((t: any) => t.id === 'pay').readers.names)).toEqual(['Benefits', 'Payroll']);
  });

  test('AC-6 The asker on the limit is not told that they can read it themselves', async () => {
    once();
    const [r] = run([[one(WHO.sipho, 'q-1')]], made('q-1', { more: { limit: ['sipho-a', 'hr-a'] } })) as [Played];
    expect(bodyOf(r).readers).toEqual({ hr: false, names: [nameOf('hr-a')] });
  });

  test('AC-7 A namesake takes over while the question is open: a reply and an outcome with words are not saved', async () => {
    once();
    const seen = '{{one:seen}}';
    const acts: Step[] = [reply(WHO.sipho, { seen }, {}, 'q-1'), outcome(WHO.sipho, { words: 'Thanks', version: 2, seen }, {}, 'q-1'), outcome(WHO.sipho, { outcome: 'not_sorted', words: 'No', seen }, {}, 'q-1')];
    const start = (head: Record<string, unknown>) => [...payTo(), ...made('q-1', { topic: topic('pay'), state: 'EMPLOYEE', more: head })];
    for (const [before, after] of [[{ handed_to: 'named-a' }, { handed_to: 'twin-a' }], [{ limit: ['named-a'] }, { limit: ['twin-a'] }]]) {
      for (const step of acts) {
        const r = play([one(WHO.sipho, 'q-1'), { ...step, bend: { 'q-1': { ...after, version: '+1' } } }], start(before!), [twin]);
        always(r);
        expect.soft(errorOf(r[1]!), JSON.stringify(after)).toEqual([409, { error: 'FORM_CHANGED' }]);
        expect.soft(messagesOf(r[1]!, 'q-1')).toHaveLength(1);
      }
    }
  });

  test('AC-7, AC-9 HR hands the question on at the very moment of "Not sorted" with words: not saved', async () => {
    once();
    const from = withHr({ state: 'EMPLOYEE' });
    const r = play([one(WHO.sipho, 'q-1'), outcome(WHO.sipho, { outcome: 'not_sorted', words: 'No', seen: '{{one:seen}}' }, { land: { help_desk: hrReplied({}, { handed_to: 'handed-a' }) } }, 'q-1')], from);
    always(r);
    expect(errorOf(r[1]!)).toEqual([409, { error: 'FORM_CHANGED' }]);
    expect(messagesOf(r[1]!, 'q-1').map((m) => m['side'])).toEqual(['asker', 'hr']);
  });

  test('AC-8, AC-9 Back with HR: the new reply date uses the topic\'s own days and the working days of the company', async () => {
    once();
    const friday = at('2027-01-15', '09:00');
    const steps = [reply(WHO.sipho, { seen: '{{one:seen}}' }, { now: friday }, 'q-1'), outcome(WHO.sipho, { outcome: 'not_sorted' }, { now: friday }, 'q-1')];
    for (const step of steps) {
      for (const [set, by] of [[{}, '2027-01-18'], [SIX, '2027-01-16']] as const) {
        const r = run([[one(WHO.sipho, 'q-1')], [step]], [...times(set as never), ...made('q-1', { topic: topic('leave', { reply_days: 1 }), state: 'EMPLOYEE', more: { reply_days: 1 } })]);
        expect.soft([bodyOf(r[1]!).reply_by, bodyOf(r[1]!).reply_days, headOf(r[1]!, 'q-1')!['day_pk']]).toEqual([by, 1, `DAY#${by}`]);
      }
    }
  });

  test('AC-9, AC-10 Sorted and not sorted leave what HR set as it is: hr_last, the handover, the limit', async () => {
    once();
    const more = { hr_last: 'ask', handed_to: 'hr-a', limit: ['hr-a'], planted_by_a_later_card: 'kept' };
    for (const body of [{ version: 1 }, { outcome: 'not_sorted' }]) {
      const r = run([[outcome(WHO.sipho, body, {}, 'q-1')]], withHr({ state: 'EMPLOYEE', more }))[0]!;
      expect.soft(headOf(r, 'q-1'), JSON.stringify(body)).toMatchObject({ ...FIXED, ...more });
    }
  });

  test('AC-5b The title in the list never comes from a message of another company', async () => {
    once();
    const stray = { ...hrMessage('q-1', LONG_AGO, 'early', A, 'Bravoco stray'), tenant_id: B };
    const r = run([[list(WHO.sipho)], [one(WHO.sipho, 'q-1')]], [...made('q-1'), stray]);
    expect([bodyOf(r[0]!).questions[0].title, bodyOf(r[1]!).title]).toEqual(['Words of q-1', 'Words of q-1']);
  });

  test('AC-5b A true "sent already" row, but of another company: never told it was sent when it was not', async () => {
    once();
    const from = withHr({ state: 'EMPLOYEE' });
    const steps = [one(WHO.sipho, 'q-1'), reply(WHO.sipho, { seen: '{{one:seen}}' }, {}, 'q-1')];
    const row = (run(steps.map((s): [Step] => [s]), from)[1]!.rows ?? []).find((x) => x.sk.startsWith('ONCE#'))!;
    const r = play(steps, [...from, { ...row, tenant_id: B }]);
    always(r);
    if (statusOf(r[1]!) === 200) expect(said(r[1]!)).toContain('One more thing.');
    else expect(messagesOf(r[1]!, 'q-1')).toHaveLength(1);
  });

  test('AC-18 201 questions when a database page ends exactly at the 200th: there are more', async () => {
    once();
    const many = Array.from({ length: 201 }, (_x, i) => made(`q-${String(i).padStart(3, '0')}`, { at: new Date(Date.parse('2026-01-01T08:00:00.000Z') + i * 3600_000).toISOString() })).flat();
    const [r] = run([[list(WHO.sipho, { pageSize: 50, quiet: true })]], many) as [Played];
    expect([bodyOf(r).questions.length, bodyOf(r).more]).toEqual([200, true]);
  });
});

// ================================================================================================ AC-22 (after merge, on the test system)

test.describe('NH-465 On the test system (after merge, once, at 1280)', () => {
  // Three sign-ins through the app, the employee's pages, then some fifteen short calls. Everything runs one after another.
  test.describe.configure({ timeout: 600_000 });

  test("AC-22 @pepla-dev Marula Foods: the Packing employee asks HR without a topic, finds it, writes back and says it is sorted; Marula's HR and manager, and the shop's HR, never read it that way", async ({ page, signIn }, testInfo) => {
    test.skip(!ON_DEV, 'Runs on pepla-dev, after merge.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once, at 1280.');
    const api = devEmployeesApi();
    type Reply = { status: number; body: any };
    /** Signs in through the app and gives that person's calls. The browser stays signed in. */
    const signInAs = async (prefix: string) => {
      const login = { email: process.env[`${prefix}_EMAIL`] ?? '', password: process.env[`${prefix}_PASSWORD`] ?? '' };
      expect(!!login.email && !!login.password, `the ${prefix} sign-in is loaded (load-e2e-logins.py)`).toBe(true);
      const token = watchIdToken(page);
      await signIn.open();
      await signIn.signInAs(login);
      await expect.poll(token, { message: `${prefix}: the sign-in hands over an ID token`, timeout: 60_000 }).not.toBe('');
      const headers = { Authorization: `Bearer ${token()}`, 'content-type': 'application/json' }; // still works for its hour after signing out
      return async (method: string, path: string, data?: unknown): Promise<Reply> => {
        const r = await page.request.fetch(`${api}/v1/help-desk${path}`, { method, headers, ...(data === undefined ? {} : { data }) });
        return { status: r.status(), body: await r.json().catch(() => null) };
      };
    };
    const away = async () => { await signOutInApp(page); await page.context().clearCookies(); };
    const tell = (r: Reply) => `${r.status} ${JSON.stringify(r.body)}`;
    const others: [string, Awaited<ReturnType<typeof signInAs>>][] = [];
    for (const [who, prefix] of [["Marula's manager", 'E2E_MANAGER_FACTORY'], ["Marula's HR", 'E2E_HR_FACTORY'], ["the shop's HR", 'E2E_HR_SHOP']] as const) {
      others.push([who, await signInAs(prefix)]);
      await away();
    }
    const packer = await signInAs('E2E_EMP_FACTORY');
    await expect(page).toHaveURL('/start', { timeout: 60_000 });

    // Asked on the page, with no topic: NH-469's test changes Marula's topics at the same time.
    const stamp = Date.now().toString(36);
    const title = `NH-465 check ${stamp}`;
    const main = page.locator('main');
    await page.goto('/ask-hr/new');
    const words = main.getByRole('textbox', { name: /^Your question/ });
    await expect(main.getByRole('radio', { name: /^No, send it to HR/ })).toBeVisible({ timeout: 60_000 });
    await words.fill(`${title}\nMade by the check on the test system. It is closed again at the end.`);
    await main.getByRole('radio', { name: /^No, send it to HR/ }).check();
    await expect(main.getByText('Everyone on the HR team can read this question.', { exact: true })).toBeVisible();
    const sending = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/v1/help-desk/questions') && r.request().method() === 'POST', { timeout: 60_000 });
    await main.getByRole('button', { name: 'Send to HR', exact: true }).click();
    const sent = await sending;
    expect(sent.status(), 'the question is saved: two rows in one transaction').toBe(201);
    const id = String((await sent.json()).id);
    await expect(main.locator('h1')).toHaveText('Your question is with HR', { timeout: 60_000 });

    let broke: unknown;
    try {
      // The list by person runs a moment behind.
      const card = main.locator('a').filter({ hasText: title });
      await expect(async () => {
        await page.goto('/ask-hr/questions');
        await expect(card).toHaveCount(1, { timeout: 5_000 });
      }).toPass({ timeout: 45_000 });
      await expect(card).toContainText('With HR');
      await card.click();
      await expect(page).toHaveURL(`/ask-hr/questions/${id}`);
      await expect(main.locator('h1')).toHaveText(title, { timeout: 60_000 });
      const answering = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith(`/v1/help-desk/questions/${id}/reply`) && r.request().method() === 'POST', { timeout: 60_000 });
      await main.getByRole('textbox', { name: /^Write back to HR/ }).fill('One more line from the check.');
      await main.getByRole('button', { name: 'Send', exact: true }).click();
      expect((await answering).status(), 'writing back is saved').toBe(200);
      await expect(main).toContainText('One more line from the check.');

      for (const [who, by] of others) {
        const missing = await by('GET', '/questions/q-nothing-here');
        expect(missing.status, `${who}, a question that is not there: ${tell(missing)}`).toBe(404);
        for (const [what, r] of [
          ['reading', await by('GET', `/questions/${id}`)], ['writing back', await by('POST', `/questions/${id}/reply`, { request_id: `nh465-${stamp}-x`, words: 'Not mine', seen: 'x' })],
          ['the outcome', await by('POST', `/questions/${id}/outcome`, { request_id: `nh465-${stamp}-y`, outcome: 'sorted', version: 2 })],
        ] as [string, Reply][]) expect([r.status, r.body], `${who}, ${what}`).toEqual([404, missing.body]);
        const list = await by('GET', '/questions');
        expect(list.status, `${who}, their own list: ${tell(list)}`).toBe(200);
        expect(list.body.questions.map((q: any) => q.id), `${who} does not have it`).not.toContain(id);
      }
    } catch (e) { broke = e; }
    // Closed whatever happened above, through the call: the page offers it only after HR replied. The first thing that went wrong is the one reported.
    const now = await packer('GET', `/questions/${id}`);
    const done = await packer('POST', `/questions/${id}/outcome`, { request_id: `nh465-${stamp}-done`, outcome: 'sorted', version: now.body?.version });
    if (broke) throw broke;
    expect(now.body?.messages?.map((m: any) => m.side), `both messages, and nobody else's: ${tell(now)}`).toEqual(['asker', 'asker']);
    expect([done.status, done.body?.state, done.body?.closed_by], tell(done)).toEqual([200, 'CLOSED', 'asker']);
  });
});
