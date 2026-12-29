import { ON_DEV, expect, test } from './support/fixtures';
import { devEmployeesApi, watchIdToken } from './support/nh-411/company-name';
import { signOutInApp } from './support/nh-459/world';
import { byName, open, type Row } from './support/nh-458/world';
import { LETTER, LONG_AGO, REQ, TOPICS, active, form, hrMessage, human, made, nameOf, pk, send, standIns, times, topic, topics } from './support/nh-465/world';
import {
  A, ADDED, B, C, HR, IN_A_YEAR, ITEM, NOW, TWIN_RECORD, WHO, addIt, ago, answered, bodyOf, call, eventRows, headOf, hrList, hrOne, hrToday, itemRows, play, saveIt, statusOf, talk, today, writes,
  type Body, type Line, type Played, type Step,
} from './support/nh-467/world';

/**
 * NH-467 (HD-10, amber): HR saves a reply as a company answer, adds a question for someone, and both sides see it on Today. Spec
 * onboarding-cards/specs/NH-467.md (round 2 PASS). What these tests pin beyond the spec is in cards/nh-467.md (T-467.n). This file: the server's half
 * (AC-1, 2, 5, 6, 7, 10, 12 and 13), run once, at 1280, before merge, with no browser: the real functions on the stand-in AWS. The pages are in
 * nh-467-page.spec.ts. The test system (AC-15) is at the end of this file.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the functions.');

const brokeDown = (r: Played) => (r.threw ? /^(InternalServerError|TransactionCanceledException|Error)$/.test(r.threw.name) : r.value?.statusCode >= 500);
const say = (r: Played) => `${statusOf(r)} ${JSON.stringify(r.threw ?? bodyOf(r) ?? '').slice(0, 400)}`;
/** Words somebody typed and names of people: never in a log line. */
const PRIVATE = ['Khumalo', 'Mandla', 'Dlamini', 'Thabo', 'Siphosethu', 'Topic ', 'payslip comes', 'letter', 'Asked in', 'Lindiwe', '@nh458', 'sub-', 'TENANT#'];
/** What holds for every step of every story. */
function always(results: Played[]): void {
  const bad: string[] = [];
  for (const r of results.flatMap((x) => (x.crossed ? [x, x.crossed] : [x]))) {
    if (!r.value && !r.threw) continue;
    if (r.threw && !brokeDown(r)) bad.push(`threw ${r.threw.name}: ${r.threw.message}`);
    if (!r.threw && Object.entries(r.value?.headers ?? {}).find(([k]) => k.toLowerCase() === 'cache-control')?.[1] !== 'no-store') bad.push(`no "no-store" on ${r.value?.statusCode}`);
    for (const c of r.calls) {
      if (c.ai || ['network', 'postmark', 'eventbridge', 'sns', 'sqs'].includes(c.service)) bad.push(`called ${c.service} ${c.op}`);
      if (c.error === 'AccessDeniedException') bad.push(`the role refuses ${c.op} ${JSON.stringify(c.input).slice(0, 300)}`);
      if (c.op === 'GetItem' && /#Q#[^"]*".*"HEAD"/.test(JSON.stringify(c.input)) && (c.input as { ConsistentRead?: boolean }).ConsistentRead !== true) bad.push('a question judged on a row that may be old');
      if (c.write && /MAIL#|#MAIL"/.test(JSON.stringify(c.input))) bad.push('wrote an email row');
    }
    if (r.value?.statusCode >= 400 && r.value.statusCode < 500 && writes(r).some((c) => !c.error)) bad.push('a refused call wrote');
    const text = String(r.value?.body ?? '');
    for (const re of [/sub-\w+/, /@nh458\.example/, /TENANT#|ten_[ab]458/, /"(asker_id|added_to|by_sub|user_sub|work_email|created_by|(hr_|person_|day_)?(pk|sk))"\s*:/]) if (re.test(text)) bad.push(`an answer holds ${re.exec(text)![0]}`);
    for (const l of r.lines) for (const s of PRIVATE) if (l.text.toLowerCase().includes(s.toLowerCase())) bad.push(`a log line holds "${s}": ${l.text.slice(0, 200)}`);
  }
  expect([...new Set(bad)], 'what holds for every answer').toEqual([]);
}
/** Runs a story; each step answers what is asked for (200 when nothing is). */
function run(steps: [Step, number?][], desk: Row[] = [], more: Row[] = [], behind: Row[] = []): Played[] {
  const r = play(steps.map(([s]) => s), desk, more, behind);
  r.forEach((x, i) => { const [s, want] = steps[i]!; if (s.event && statusOf(x) !== (want ?? 200)) throw new Error(`step ${i + 1} should answer ${want ?? 200}: ${say(x)}\n${x.lines.map((l) => l.text).join('\n').slice(0, 800)}`); });
  always(r);
  return r;
}
const one = (step: Step, want: number, desk: Row[] = [], more: Row[] = []): Played => run([[step, want]], desk, more)[0]!;
const named = (id = 'named-a') => byName(id, LONG_AGO);
/** The usual topics, with these people named to answer Pay. */
const payTo = (...ids: string[]): Row[] => topics(TOPICS.map((t) => (t.id === 'pay' ? { ...t, answerers: ids.map((id) => named(id)) } : t)));
const PAY = topic('pay');
const Q = 'q-uestion-of-sipho';
const itemsOf = (r: Played, t = A) => itemRows(r, t).filter((x) => x.pk === pk(t, 'ITEMS'));
const without = (o: Body, ...keys: string[]): Body => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));

test.describe('NH-467 Saving a reply as a company answer (once, at 1280)', () => {
  test.describe.configure({ timeout: 300_000 });

  test('AC-1 What is saved is a draft like a typed one: no row, no answer and no log line leads back to the question', async () => {
    once();
    const desk = answered(Q, { topic: PAY, words: 'My bank wants a letter' });
    const [typed] = run([[saveIt(HR.hr, undefined), 201]], desk) as [Played];
    const [saved, , after, found] = run([[saveIt(HR.hr, Q), 201], [call(C.staffItem, WHO.zodwa, { id: '{{item:id}}' }), 404], [call(C.publish, HR.hr, { id: '{{item:id}}', body: { version: 1, request_id: 'publish-467-1' } })], [call(C.staffItem, WHO.zodwa, { id: '{{item:id}}' })]], desk) as [Played, Played, Played, Played];
    const id = bodyOf(saved).id;
    expect(bodyOf(saved), 'the answer to the page is the one of a typed answer').toEqual(bodyOf(typed));
    expect(bodyOf(saved)).toMatchObject({ state: 'DRAFT', version: 1, published_version: null });
    expect(itemRows(saved), 'the very same rows as a typed answer: nothing more, and an id that owes the question nothing').toEqual(itemRows(typed));
    expect(itemRows(saved).length, 'the item and its version').toBe(2);
    for (const [what, r] of [['saved', saved], ['published', after]] as const) {
      const text = JSON.stringify(itemRows(r));
      for (const trace of [Q, 'sipho', nameOf('sipho-a'), 'My bank wants', 'from_question', 'saved_answer', 'q-uestion']) expect(text, `${what}: "${trace}" on the item, its version or its search row`).not.toContain(trace);
    }
    expect(statusOf(found), 'once published, staff find it').toBe(200);
    // On the question: one mark, and nothing else.
    const [head, message] = desk as [Row, Row];
    expect(headOf(saved, Q), 'the question keeps its version, moment and places in the lists').toEqual({ ...head, saved_answer: true });
    expect((saved.rows ?? []).filter((x) => x.pk === pk(A, 'Q', Q)), 'no other row under the question').toHaveLength(desk.length);
    expect((saved.rows ?? []).filter((x) => x.pk === pk(A, 'QHR', Q)), 'and no line of what happened').toEqual([]);
    expect((saved.rows ?? []).find((x) => x.sk === message.sk)).toEqual(message);
    for (const l of [...saved.lines, ...after.lines]) expect(l.text, 'no log line names the question, or ties the two').not.toMatch(new RegExp(`${Q}|question of|from_question`));
    expect(id).not.toContain('uestion-of');
    expect(saved.lines.map((l) => l.text), 'the log says of it what it says of a typed answer: no person, no word that it came from a question').toEqual(typed.lines.map((l) => l.text));
  });

  test('AC-1 The state never comes from the body, and staff search finds a saved reply only once it is published', async () => {
    once();
    const search = call(C.staffSearch, WHO.zodwa, { query: { q: 'quokka' } });
    const extra: Body = { title: 'About the quokka letter', state: 'PUBLISHED', published_version: 1, confirmed_at: NOW, publish: true, tenant_id: B };
    const [saved, before, , after] = run([[saveIt(HR.hr, Q, extra), 201], [search], [call(C.publish, HR.hr, { id: '{{item:id}}', body: { version: 1, request_id: 'publish-467-1' } })], [search]], answered(Q)) as [Played, Played, Played, Played];
    expect(itemsOf(saved)).toHaveLength(1);
    expect(itemsOf(saved)[0]).toMatchObject({ tenant_id: A, state: 'DRAFT', published_version: null });
    expect(headOf(saved, Q)!['saved_answer']).toBe(true);
    expect(String(before.value.body), 'a draft').not.toContain('quokka letter');
    expect(String(after.value.body), 'published').toContain('quokka letter');
  });

  test('AC-2 Only HR may save, and only from a question they may read: refusals are the same as for a question that is not there', async () => {
    once();
    const limited = (people: string[]) => ({ more: { limit: people } });
    const desk = [
      ...payTo('named-a', 'away-a'), ...standIns([{ away_id: 'away-a', person_id: 'standin-a', from: '2027-01-01', to: '2027-02-01', since: LONG_AGO }]),
      ...answered(Q, { topic: PAY, more: { handed_to: 'handed-a' } }), ...answered('q-own', { asker: 'hr-a' }), ...answered('q-shut', limited(['hradmin-a'])), ...answered('q-nobody', limited([])), ...answered('q-only-b', { tenant: B }),
      { ...answered('q-planted')[0]!, tenant_id: B },
    ];
    for (const by of [WHO.named, WHO.standin, WHO.handed, WHO.admin, WHO.sipho, WHO.manager]) {
      const r = one(saveIt(by, Q), 403, desk);
      expect.soft(itemsOf(r), by.name).toEqual([]);
      expect.soft(headOf(r, Q)!['saved_answer'], by.name).toBeUndefined();
    }
    const missing = one(saveIt(HR.hr, 'q-nothing'), 404, desk);
    for (const id of ['q-own', 'q-shut', 'q-nobody', 'q-only-b', 'q-planted']) {
      const r = one(saveIt(HR.hr, id), 404, desk);
      expect.soft(r.value, `${id}: exactly the answer for one that does not exist`).toEqual(missing.value);
      expect.soft(itemsOf(r), id).toEqual([]);
    }
  });

  test('AC-2 The caller is looked at first: left, or two records on one sign-in is 403 before the question is read; HR without a record goes on', async () => {
    once();
    const desk = [...answered(Q), ...answered('q-limited', { more: { limit: ['hr-a'] } })];
    for (const by of [HR.left, HR.twice]) {
      const r = one(saveIt(by, Q), 403, desk);
      expect.soft(itemsOf(r), by.name).toEqual([]);
      expect.soft(JSON.stringify(r.calls), `${by.name}: the question is not read`).not.toContain(Q);
      expect.soft(one(saveIt(by, 'q-nothing'), 403, desk).value, `${by.name}: the same for one that is not there`).toEqual(r.value);
    }
    expect(headOf(one(saveIt(HR.noRecord, Q), 201, desk), Q)!['saved_answer']).toBe(true);
    one(saveIt(HR.noRecord, 'q-limited'), 404, desk);
  });

  test('AC-2 The order of the refusals: the form, the question, the answer\'s own fields, a limit, no reply yet', async () => {
    once();
    const quiet = made('q-quiet');
    const desk = [...answered(Q), ...answered('q-limited', { more: { limit: ['hr-a'] } }), ...quiet, ...made('q-asked', { state: 'EMPLOYEE', more: { hr_last: 'ask' } }), hrMessage('q-asked', ago(1)), ...made('q-both', { more: { limit: ['hr-a'] } })];
    const cases: [string, unknown, Body, number, string?][] = [
      ['a limited question they are on', 'q-limited', {}, 409, 'QUESTION_LIMITED'], ['nobody replied', 'q-quiet', {}, 409, 'NO_REPLY_YET'], ['HR only asked something back', 'q-asked', {}, 409, 'NO_REPLY_YET'],
      ['limited, and nobody replied', 'q-both', {}, 409, 'QUESTION_LIMITED'], ['limited, with an empty title', 'q-limited', { title: '' }, 400, 'INVALID_ITEM'], ['not there, with an empty title', 'q-nothing', { title: '' }, 404],
      ['a wrong field', Q, { topic_id: 'hours' }, 400, 'INVALID_ITEM'], ['not there, as an article', 'q-nothing', { kind: 'article' }, 400, 'INVALID_FIELD'], ['an article', Q, { kind: 'article' }, 400, 'INVALID_FIELD'],
      ['a link', Q, { kind: 'link' }, 400, 'INVALID_FIELD'], ['no request id', Q, { request_id: undefined }, 400, 'INVALID_FIELD'], ['an empty id', '', {}, 400, 'INVALID_FIELD'], ['a number', 5, {}, 400, 'INVALID_FIELD'], ['a list', [Q], {}, 400, 'INVALID_FIELD'],
      ['an id with a # in it', `${Q}#HEAD`, {}, 400, 'INVALID_FIELD'], ['a very long id', 'q'.repeat(65), {}, 400, 'INVALID_FIELD'],
    ];
    const r = play(cases.map(([, from, b]) => saveIt(HR.hr, from, b)), desk);
    always(r);
    cases.forEach(([what, , , status, error], i) => {
      expect.soft(statusOf(r[i]!), `${what}: ${say(r[i]!)}`).toBe(status);
      if (error) expect.soft(bodyOf(r[i]!).error, what).toBe(error);
      expect.soft(itemsOf(r[i]!), `${what}: nothing is saved`).toEqual([]);
      expect.soft((r[i]!.rows ?? []).some((x) => x['saved_answer'] !== undefined), `${what}: no mark`).toBe(false);
    });
  });

  test('AC-2 "No limit" is anything that is not a list: missing, null and empty all save', async () => {
    once();
    for (const [what, limit] of [['missing', undefined], ['null', null], ['empty text', '']] as const) {
      const [head, ...rest] = answered(Q) as [Row, ...Row[]];
      const bare = without(head, 'limit') as Row;
      const r = one(saveIt(HR.hr, Q), 201, [limit === undefined ? bare : { ...bare, limit }, ...rest]);
      expect.soft(headOf(r, Q)!['saved_answer'], what).toBe(true);
    }
  });

  test('AC-2 A limit set between the look and the write: nothing is saved', async () => {
    once();
    const desk = answered(Q);
    for (const [what, limit, status] of [['with this person on it', ['hr-a'], 409], ['without them', ['hradmin-a'], 404]] as const) {
      const r = one(saveIt(HR.hr, Q, {}, { land: { help_desk: [{ ...desk[0]!, limit, version: 5 }] } }), status, desk);
      if (status === 409) expect.soft(bodyOf(r).error, what).toBe('QUESTION_LIMITED');
      expect.soft(itemRows(r), `${what}: no item`).toEqual([]);
      expect.soft(headOf(r, Q), `${what}: no mark`).toEqual({ ...desk[0]!, limit, version: 5 });
    }
  });

  test('AC-2 A repeat gives its draft back before any other check, and writes nothing', async () => {
    once();
    const desk = [...answered(Q, { topic: PAY }), ...answered('q-other')];
    const full = Array.from({ length: 1000 }, (_x, i): Row => ({ pk: pk(A, 'ITEMS'), sk: `ITEM#full-${i}`, tenant_id: A, item_id: `full-${i}`, kind: 'question', title: `Full ${i}`, topic_id: 'pay', audience: { kind: 'all' }, review_on: IN_A_YEAR, state: 'DRAFT', version: 1, rev: 1, published_version: null, changed_at: LONG_AGO }));
    const hidden = topics(TOPICS.map((t) => (t.id === 'pay' ? { ...t, shown: false } : t)));
    const [first, a, b, c, d, other, fresh] = run([
      [saveIt(HR.hr, Q), 201], [saveIt(HR.hr, Q)], [saveIt(HR.hr, Q, {}, { put: { help_desk: hidden } })], [saveIt(HR.hr, Q, {}, { put: { help_desk: full } })], [saveIt(HR.hr, Q, {}, { now: '2028-03-01T08:00:00.000Z' })],
      [saveIt(HR.hr, Q, { title: 'Something else' }), 409], [saveIt(HR.hr, Q, { request_id: 'save-467-0002', topic_id: 'leave' }, { now: NOW }), 409],
    ], desk) as [Played, Played, Played, Played, Played, Played, Played];
    for (const [what, r] of [['twice', a], ['the topic is hidden since', b], ['the library is full since', c], ['the check date has passed', d]] as const) {
      expect.soft(bodyOf(r).id, what).toBe(bodyOf(first).id);
      expect.soft(writes(r), `${what}: nothing is written`).toEqual([]);
    }
    expect(bodyOf(other).error).toBe('REQUEST_USED');
    expect(bodyOf(fresh).error, 'a new one is refused as NH-461 does').toBe('LIBRARY_FULL');
    // The right to read is asked first, also for a repeat.
    run([[saveIt(HR.hr, Q), 201], [saveIt(HR.hr, Q, {}, { bend: { [Q]: { limit: ['hradmin-a'] } } }), 404]], desk);
  });

  test('AC-2 Two presses at the same moment are one draft', async () => {
    once();
    const [r] = play([saveIt(HR.hr, Q, {}, { cross: saveIt(HR.hr, Q) })], answered(Q)) as [Played];
    always([r]);
    expect([statusOf(r), statusOf(r.crossed!)].sort(), 'both hear that it is saved').toEqual([200, 201]);
    expect(bodyOf(r).id).toBe(bodyOf(r.crossed!).id);
    expect(itemsOf(r)).toHaveLength(1);
    expect(headOf(r, Q)!['saved_answer']).toBe(true);
  });

  test('AC-2 A colleague\'s reply crossing the write: saved at the second try; a second crossing is a fault, never "saved"', async () => {
    once();
    const desk = answered(Q);
    // Where the question stands in the transaction, so that AWS's reasons can be given in its order.
    const [plain] = play([saveIt(HR.hr, Q)], desk) as [Played];
    const parts = writes(plain).at(-1)!.input.TransactItems.map((t: Record<string, unknown>) => JSON.stringify(t)) as string[];
    expect(parts.filter((t) => t.includes(Q)), 'the mark is in the same transaction as the item').toHaveLength(1);
    const reasons = parts.map((t) => (t.includes(Q) ? 'TransactionConflict' : 'None'));
    const [second] = run([[saveIt(HR.hr, Q, {}, { fail: { op: 'TransactWriteItems', reasons, once: true } }), 201]], desk) as [Played];
    expect(itemsOf(second)).toHaveLength(1);
    expect(headOf(second, Q)!['saved_answer']).toBe(true);
    const [twice] = play([saveIt(HR.hr, Q, {}, { fail: { op: 'TransactWriteItems', reasons } })], desk) as [Played];
    expect(brokeDown(twice), `a fault, not an answer: ${say(twice)}`).toBe(true);
    expect(itemRows(twice)).toEqual([]);
    expect(headOf(twice, Q)).toEqual(desk[0]);
    expect(twice.calls.filter((c) => c.op === 'TransactWriteItems'), 'one more try, no more').toHaveLength(2);
    // A real reply lands in between: it stays, and so does the mark.
    const reply = call(C.hrReply, HR.two, { id: Q, body: { request_id: 'reply-467-1', words: 'And one more thing.', version: 4 } });
    const [real] = run([[saveIt(HR.hr, Q, {}, { cross: reply }), 201]], desk) as [Played];
    expect(statusOf(real.crossed!), say(real.crossed!)).toBe(200);
    expect(headOf(real, Q)).toMatchObject({ version: 5, saved_answer: true });
  });

  test('AC-2 Item and mark together or not at all, and a fault is never an answer', async () => {
    once();
    const desk = answered(Q);
    for (const fail of [{ op: 'TransactWriteItems' }, { op: 'TransactWriteItems', name: 'ProvisionedThroughputExceededException' }, { op: 'GetItem', has: Q }]) {
      const [r] = play([saveIt(HR.hr, Q, {}, { fail })], desk) as [Played];
      expect.soft(!!r.threw || r.value.statusCode >= 500, `${JSON.stringify(fail)}: ${say(r)}`).toBe(true);
      expect.soft(itemRows(r)).toEqual([]);
      expect.soft(headOf(r, Q)).toEqual(desk[0]);
    }
    const [ok] = run([[saveIt(HR.hr, Q), 201]], desk) as [Played];
    expect(writes(ok), 'one write').toHaveLength(1);
  });

  test('AC-2 Company B with the same person, topic and question ids, straight after A on the same warm function, marks only its own question', async () => {
    once();
    const desk = [...answered(Q, { topic: PAY }), ...answered(Q, { topic: PAY, tenant: B })];
    const [a, b] = run([[saveIt(HR.hr, Q), 201], [saveIt(HR.twin, Q), 201]], desk, [TWIN_RECORD]) as [Played, Played];
    expect([headOf(a, Q)!['saved_answer'], headOf(a, Q, B)!['saved_answer']], 'after A').toEqual([true, undefined]);
    expect(headOf(b, Q, B), 'after B').toEqual({ ...desk.find((r) => r.sk === 'HEAD' && r['tenant_id'] === B)!, saved_answer: true });
    expect([itemsOf(b).length, itemsOf(b, B).length]).toEqual([1, 1]);
    expect(itemRows(b), "A's rows stay as they were").toEqual(itemRows(a));
    // Only A's question is there: B is told what it is told for any id.
    const only = [...answered(Q)];
    const [, mine, none] = run([[saveIt(HR.hr, Q), 201], [saveIt(HR.twin, Q), 404], [saveIt(HR.twin, 'q-nothing'), 404]], only, [TWIN_RECORD]) as [Played, Played, Played];
    expect(mine.value).toEqual(none.value);
  });

  test('AC-2 Saved also when the employee has written again or HR has closed it; a colleague saving the same reply is not refused', async () => {
    once();
    for (const [what, more] of [['with HR again', { state: 'WAITING', hr_last: null }], ['closed by HR', { state: 'CLOSED', closed_by: 'hr' }], ['closed by the employee', { state: 'CLOSED', closed_by: 'asker' }]] as const) {
      const r = one(saveIt(HR.hr, Q), 201, answered(Q, { more }));
      expect.soft(headOf(r, Q)!['saved_answer'], what).toBe(true);
    }
    const [, second] = run([[saveIt(HR.hr, Q), 201], [saveIt(HR.two, Q, { request_id: 'save-467-0002' }), 201]], answered(Q)) as [Played, Played];
    expect(itemsOf(second), 'two drafts, one of them simply never published').toHaveLength(2);
  });

  test('AC-2 Changing and publishing an answer do not know the question', async () => {
    once();
    const [, put, publish] = run([
      [saveIt(HR.hr, undefined), 201], [call(C.put, HR.hr, { id: '{{item:id}}', body: { ...ITEM, title: 'New', version: 1, from_question: Q } }), 400], [call(C.publish, HR.hr, { id: '{{item:id}}', body: { version: 1, request_id: 'publish-467-1', from_question: Q } }), 400],
    ], answered(Q)) as [Played, Played, Played];
    for (const r of [put, publish]) expect.soft([bodyOf(r).error, bodyOf(r).field]).toEqual(['INVALID_FIELD', 'from_question']);
    expect(headOf(publish, Q)!['saved_answer']).toBeUndefined();
  });
});

test.describe('NH-467 Adding a question for someone (once, at 1280)', () => {
  test.describe.configure({ timeout: 300_000 });

  test('AC-5 A question for somebody without email and sign-in is a question like any other, and says who added it', async () => {
    once();
    const typed = run([[form(WHO.sipho)], [send(WHO.sipho, { topic_id: 'pay', words: ADDED }), 201]]) as [Played, Played];
    const [before, r, after] = run([[hrList(HR.hr)], [addIt(HR.hr, { topic_id: 'pay', words: `  ${ADDED}\n` }), 201], [hrList(HR.hr)]], made('q-older')) as [Played, Played, Played];
    const { id } = bodyOf(r);
    expect(bodyOf(r), 'the answer is the id and nothing more').toEqual({ id: expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/) });
    const head = headOf(r, id)!;
    const model = headOf(typed[1], bodyOf(typed[1]).id)!;
    expect(head).toMatchObject({ source: 'hr', asker_id: 'mandla-a', added_by: 'hr-a', added_by_name: nameOf('hr-a'), state: 'WAITING', version: 1 });
    expect(head['added_to'] ?? null).toBeNull();
    const own = ['pk', 'question_id', 'asker_id', 'source', 'hr_sk', 'person_pk', 'person_sk', 'day_sk', 'added_by', 'added_by_name', 'added_to'];
    expect(without(head, ...own), 'dates, reply date, state, topic and places are those of an employee\'s own').toEqual(without(model, ...own));
    expect([head['hr_sk'], head['person_pk'], head['person_sk'], head['day_sk']]).toEqual([`${NOW}#${id}`, pk(A, 'ASKER', 'mandla-a'), `${NOW}#${id}`, `${A}#${id}`]);
    const said = (r.rows ?? []).filter((x) => x.pk === pk(A, 'Q', id) && x.sk.startsWith('MSG#'));
    expect(said).toHaveLength(1);
    expect(said[0], 'they asked it, HR typed it').toMatchObject({ side: 'asker', by: 'mandla-a', by_name: 'Mandla Dlamini', words: ADDED, at: NOW, extra: [] });
    expect(JSON.stringify([head, said]), 'no address or sign-in id on a row the employee\'s side can read').not.toMatch(/sub-|@nh458/);
    expect(eventRows(r, id), 'one line of who did it').toHaveLength(1);
    expect(eventRows(r, id)[0]).toMatchObject({ tenant_id: A, event: 'added', by: 'hr-a', by_sub: 'sub-hr-a', by_name: nameOf('hr-a'), at: NOW });
    expect(writes(r), 'all in one transaction').toHaveLength(1);
    // HR's list: the right name and topic, and one more waiting.
    const line = bodyOf(after).questions.find((q: any) => q.id === id);
    expect(line).toMatchObject({ from: 'Mandla Dlamini', topic: { id: 'pay' }, reply_by: model['reply_by'], title: 'He asks when his last payslip comes.' });
    expect(bodyOf(after).counts.hr - bodyOf(before).counts.hr).toBe(1);
    // One line in the log, without a person or a word.
    const log = r.lines.map((l) => l.text).filter((t) => t.includes('QUESTION_ADDED'));
    expect(log).toHaveLength(1);
    expect(log[0]).toContain(id);
    expect(log[0]).not.toMatch(/mandla|hr-a/i);
  });

  test('AC-5 The employee who can sign in finds it under their own questions, can write back, and sees who added it', async () => {
    once();
    const r = run([
      [addIt(HR.hr, { person_id: 'sipho-a', topic_id: 'letters' }), 201], [call(C.mine, WHO.sipho)], [call(C.one, WHO.sipho, { id: '{{q:id}}' }, { as: 'one' })],
      [call(C.hrOne, HR.two, { id: '{{q:id}}' })], [addIt(HR.noName, { person_id: 'sipho-a', request_id: 'add-467-0002' }), 201], [call(C.one, WHO.sipho, { id: '{{q:id}}' })], [call(C.hrOne, HR.two, { id: '{{q:id}}' })],
      [addIt(HR.noRecord, { person_id: 'sipho-a', request_id: 'add-467-0003' }), 201], [call(C.one, WHO.sipho, { id: '{{q:id}}' })],
      [call({ ...C.one, method: 'POST', key: 'POST /v1/help-desk/questions/{id}/reply', path: '/v1/help-desk/questions/{id}/reply' }, WHO.sipho, { id: '{{one:id}}', body: { request_id: 'back-467-1', words: 'Thank you.', seen: '{{one:seen}}' } })],
      [call(C.one, WHO.zodwa, { id: '{{one:id}}' }), 404],
    ]);
    const [added, mine, his, hers, noName, his2, hers2, noRecord, his3, back] = r as [Played, Played, Played, Played, Played, Played, Played, Played, Played, Played];
    const { id } = bodyOf(added);
    expect(bodyOf(mine).questions.map((q: any) => q.id)).toEqual([id]);
    expect(bodyOf(his)).toMatchObject({ added_by: nameOf('hr-a'), extra: [], messages: [{ side: 'asker', name: nameOf('sipho-a'), words: ADDED }] });
    expect(bodyOf(hers).added_by).toBe(nameOf('hr-a'));
    expect(bodyOf(back).messages).toHaveLength(2);
    // Nobody's name is known: "Added by HR" on the pages, and the line of what happened still knows who.
    const second = bodyOf(noName).id;
    expect(headOf(noName, second)).toMatchObject({ added_by: null, added_by_name: null, source: 'hr' });
    expect(eventRows(noName, second)[0]).toMatchObject({ event: 'added', by: null, by_sub: 'sub-noname-a', by_name: null });
    expect([bodyOf(his2).added_by, bodyOf(hers2).added_by]).toEqual([null, null]);
    expect(bodyOf(noRecord).id).not.toBe(second);
    expect(bodyOf(his3).added_by, 'the name in the sign-in, when there is no record').toBe('Lindiwe Sithole');
  });

  test('AC-5 With the help desk closed to staff HR adds one, and the employee still hears that it is not open', async () => {
    once();
    const [, his] = run([[addIt(HR.hr, { person_id: 'sipho-a' }), 201], [call(C.mine, WHO.sipho), 403]], open(A, false)) as [Played, Played];
    expect(bodyOf(his).error).toBe('NOT_OPEN');
  });

  test('AC-5 Twice, and twice at the same moment, is one question; other words under the same request are refused; nobody else\'s request meets it', async () => {
    once();
    const desk = [...payTo('named-a')];
    const b: Body = { person_id: 'sipho-a', topic_id: 'pay', answered_by: 'zodwa-a' };
    const r = run([
      [addIt(HR.hr, b), 201], [addIt(HR.hr, b)], [call(C.assign, HR.hr, { id: '{{q:id}}', body: { version: 1, person_id: null, topic_id: 'leave' } })], [addIt(HR.hr, b)],
      [addIt(HR.hr, { ...b, words: 'Other words' }), 409], [addIt(HR.hr, { ...b, person_id: 'mandla-a' }), 409], [addIt(HR.hr, { ...b, topic_id: 'leave' }), 409], [addIt(HR.hr, { ...b, answered_by: null }), 409],
    ], desk);
    const { id } = bodyOf(r[0]!);
    for (const i of [1, 3]) { expect.soft(bodyOf(r[i]!), 'the same question').toEqual({ id, has_list: false }); expect.soft(writes(r[i]!), 'nothing is written').toEqual([]); }
    for (const x of r.slice(4)) expect.soft(bodyOf(x).error).toBe('REQUEST_USED');
    // The topic was hidden since. The question is there, so the second press still hears that it was added.
    const later = (r[0]!.rows ?? []).filter((x) => /#Q(HR)?#/.test(x.pk));
    const hidden = one(addIt(HR.hr, b), 200, [...later, ...topics(TOPICS.map((t) => (t.id === 'pay' ? { ...t, shown: false } : t)))]);
    expect(bodyOf(hidden).id).toBe(id);
    expect(writes(hidden)).toEqual([]);
    const [both] = play([addIt(HR.hr, {}, { cross: addIt(HR.hr) })]) as [Played];
    always([both]);
    expect([statusOf(both), statusOf(both.crossed!)].sort()).toEqual([200, 201]);
    expect((both.rows ?? []).filter((x) => x.sk === 'HEAD')).toHaveLength(1);
    expect(eventRows(both, bodyOf(both).id)).toHaveLength(1);
    // One request id from HR for Sipho, from Sipho, from HR as an employee, from another HR person, and from company B's HR with the same sign-in id.
    const ids = run([
      [addIt(HR.hr, { person_id: 'sipho-a', request_id: REQ }), 201], [form(WHO.sipho)], [send(WHO.sipho, { words: ADDED }), 201], [form(WHO.hr)], [send(WHO.hr, { words: ADDED }), 201], [addIt(HR.two, { person_id: 'sipho-a', request_id: REQ }), 201], [addIt(HR.twin, { person_id: 'sipho-b', request_id: REQ }), 201],
    ], [], [TWIN_RECORD]).map((x) => bodyOf(x).id).filter(Boolean);
    expect(new Set(ids).size, 'five questions').toBe(5);
  });

  test('AC-5 HR chooses who answers: they are told whether that person has a list to find it in', async () => {
    once();
    const desk = payTo('named-a');
    const add = (answered_by: string | null, request_id: string) => addIt(HR.hr, { topic_id: 'pay', answered_by, request_id });
    const [a, b, c, d, read] = run([[add('named-a', 'who-0001'), 201], [add('hradmin-a', 'who-0002'), 201], [add(null, 'who-0003'), 201], [add('zodwa-a', 'who-0004'), 201], [call(C.hrOne, WHO.zodwa, { id: '{{q:id}}' })]], desk) as [Played, Played, Played, Played, Played];
    expect([a, b, c, d].map((r) => bodyOf(r).has_list)).toEqual([true, true, undefined, false]);
    expect([a, b, c, d].map((r) => headOf(r, bodyOf(r).id)!['handed_to'] ?? null)).toEqual(['named-a', 'hradmin-a', null, 'zodwa-a']);
    expect(bodyOf(read), 'the person chosen reads it').toMatchObject({ added_by: nameOf('hr-a'), cannot_reach: 'no_email' });
    expect(bodyOf(one(add('named-a', 'who-0001'), 201, [...desk, ...open(A, false)])).has_list, 'before the help desk opens they have no list').toBe(false);
  });

  test('AC-6 Refused, with the same words for a leaver, a person of company B and nobody at all; nothing is written', async () => {
    once();
    const cases: [string, Body, string, string?][] = [
      ['nobody', { person_id: 'nobody-a' }, 'person_id', 'UNKNOWN_PERSON'], ['a leaver', { person_id: 'left-a' }, 'person_id', 'UNKNOWN_PERSON'], ['withdrawn', { person_id: 'gone-a' }, 'person_id', 'UNKNOWN_PERSON'], ["company B's person", { person_id: 'onlyb-b' }, 'person_id', 'UNKNOWN_PERSON'],
      ['themselves', { person_id: 'hr-a' }, 'person_id', 'IS_YOU'], ['no person', { person_id: undefined }, 'person_id'], ['an empty person', { person_id: '' }, 'person_id'], ['a person with a #', { person_id: 'sipho-a#x' }, 'person_id'], ['a list of people', { person_id: ['sipho-a'] }, 'person_id'], ['a long id', { person_id: 'x'.repeat(65) }, 'person_id'],
      ['the private topic', { topic_id: 'private' }, 'topic_id'], ['a hidden topic', { topic_id: 'hours' }, 'topic_id'], ['a topic that is not there', { topic_id: 'nothing' }, 'topic_id'], ['an empty topic', { topic_id: '' }, 'topic_id'], ['a topic with a #', { topic_id: 'pay#' }, 'topic_id'], ['a topic as a number', { topic_id: 1 }, 'topic_id'],
      ['answerer: no sign-in', { answered_by: 'thabo-a' }, 'answered_by', 'NO_SIGN_IN'], ['answerer: nobody', { answered_by: 'nobody-a' }, 'answered_by', 'UNKNOWN_PERSON'], ['answerer: left', { answered_by: 'left-a' }, 'answered_by', 'UNKNOWN_PERSON'], ["answerer: company B's", { answered_by: 'onlyb-b' }, 'answered_by', 'UNKNOWN_PERSON'],
      ['answerer: the asker', { person_id: 'sipho-a', answered_by: 'sipho-a' }, 'answered_by', 'IS_ASKER'], ['answerer: empty', { answered_by: '' }, 'answered_by'], ['answerer: with a #', { answered_by: 'named-a#' }, 'answered_by'],
      ['no words', { words: '  \n ' }, 'words'], ['words that are too long', { words: 'x'.repeat(4001) }, 'words'], ['words as a list', { words: ['x'] }, 'words'], ['no request id', { request_id: undefined }, 'request_id'], ['a short request id', { request_id: 'x' }, 'request_id'],
    ];
    const r = play(cases.map(([, b]) => addIt(HR.hr, b)), topics([...TOPICS, topic('private')]));
    always(r);
    cases.forEach(([what, , field, code], i) => {
      expect.soft([statusOf(r[i]!), bodyOf(r[i]!).error, bodyOf(r[i]!).field], what).toEqual([400, 'INVALID_FIELD', field]);
      if (code) expect.soft(bodyOf(r[i]!).code, what).toBe(code);
      expect.soft(writes(r[i]!), `${what}: nothing is written`).toEqual([]);
    });
    for (const i of [1, 2, 3]) expect.soft(r[i]!.value, `${cases[i]![0]}: not told apart from nobody`).toEqual(r[0]!.value);
    for (const i of [6, 7, 8, 9, 13, 14, 15, 21, 22]) expect.soft(r[i]!.calls.filter((c) => /sipho|named-a|x{65}/.test(JSON.stringify(c.input))), `${cases[i]![0]}: nothing is read by it`).toEqual([]);
    expect(addIt(HR.hr, { words: 'x'.repeat(4000) }) && statusOf(play([addIt(HR.hr, { words: 'x'.repeat(4000) })])[0]!), 'four thousand is fine').toBe(201);
  });

  test('AC-6 Only HR may add; the company and the writer never come from the body; a required extra question does not stop it', async () => {
    once();
    const desk = [...payTo('named-a', 'away-a'), ...standIns([{ away_id: 'away-a', person_id: 'standin-a', from: '2027-01-01', to: '2027-02-01', since: LONG_AGO }])];
    for (const by of [WHO.sipho, WHO.named, WHO.standin, WHO.manager, WHO.admin, HR.left, HR.twice]) expect.soft(writes(one(addIt(by, { person_id: 'zodwa-a' }), 403, desk)), by.name).toEqual([]);
    expect(LETTER.some((e) => e.required), 'the topic has a required extra question').toBe(true);
    const planted: Body = { topic_id: 'letters', tenant_id: B, asker_id: 'zodwa-a', added_by: 'zodwa-a', added_by_name: 'Somebody Else', by: 'zodwa-a', by_name: 'Somebody Else', source: 'asker', state: 'CLOSED', at: LONG_AGO, asked_at: LONG_AGO, limit: ['zodwa-a'], extra: { who: 'x' } };
    const r = one(addIt(HR.hr, planted), 201, desk);
    const head = headOf(r, bodyOf(r).id)!;
    expect(head).toMatchObject({ tenant_id: A, asker_id: 'mandla-a', added_by: 'hr-a', added_by_name: nameOf('hr-a'), source: 'hr', state: 'WAITING', asked_at: NOW });
    expect(head['limit'] ?? null).toBeNull();
    expect(JSON.stringify(r.rows)).not.toContain('Somebody Else');
  });

  test('AC-5 The reply date follows the settings of the moment, for a topic with its own days and for none', async () => {
    once();
    const desk = times({ reply_days: 5, working_days: ['MON', 'WED'] });
    const [a, b, c] = run([[addIt(HR.hr, { topic_id: 'leave' }), 201], [addIt(HR.hr, { request_id: 'add-467-0002' }), 201], [addIt(HR.twin, { person_id: 'sipho-b' }), 201]], [...desk, ...times({ reply_days: 1 }, B)], [TWIN_RECORD]) as [Played, Played, Played];
    expect([headOf(a, bodyOf(a).id), headOf(b, bodyOf(b).id), headOf(c, bodyOf(c).id, B)].map((h) => h!['reply_by']), 'the topic, company A, company B').toEqual(['2027-01-13', '2027-01-27', '2027-01-12']);
  });

  test('AC-13 A failed read or write while adding is a fault, and leaves nothing', async () => {
    once();
    // Each try is a new question. One whose last look (has this person a list?) failed may be there, but then whole: a second press finds it.
    const last = failsEverywhere('adding', (i) => addIt(HR.hr, { person_id: 'sipho-a', topic_id: 'pay', answered_by: 'named-a', request_id: `fails-467-${i}` }), payTo('named-a')).at(-1)!;
    const pks = (test_: (x: Row) => boolean) => (last.rows ?? []).filter(test_).map((x) => x.pk.replace('#QHR#', '#Q#')).sort();
    const whole = pks((x) => x.sk === 'HEAD');
    expect([pks((x) => x.sk.startsWith('MSG#')), pks((x) => x['event'] === 'added')], 'question, first message and line together, or none of them').toEqual([whole, whole]);
    const [r] = play([addIt(HR.hr, {}, { fail: { op: 'TransactWriteItems' } })]) as [Played];
    expect(brokeDown(r), say(r)).toBe(true);
    expect((r.rows ?? []).filter((x) => /#Q(HR)?#/.test(x.pk)), 'the write failed: nothing is there').toEqual([]);
  });
});

/** Fails each read and write of a call in turn (its own table and the people): it may never be answered as if all went well. */
function failsEverywhere(what: string, step: (i: number) => Step, desk: Row[] = [], more: Row[] = []): Played[] {
  const [ok] = play([step(0)], desk, more) as [Played];
  expect(statusOf(ok), `${what}: ${say(ok)}`).toBeLessThan(300);
  const own = ok.calls.filter((c) => c.service === 'dynamodb' && !/tenants/.test(String(c.input.TableName ?? '')));
  const seen: Record<string, number> = {};
  const tries = own.map((c) => { const table = /core-people/.test(String(c.input.TableName)) ? 'core_people' : 'help_desk'; const k = `${c.op} ${table}`; seen[k] = (seen[k] ?? 0) + 1; return { op: c.op, table, skip: seen[k]! - 1 }; });
  expect(tries.length, `${what}: it reads something`).toBeGreaterThan(1);
  // Between two of them somebody else's call: reads still under way when another one failed must not end up in the next try.
  const between: Step = today(WHO.admin, {}, { quiet: true });
  const r = play(tries.flatMap((fail, i) => [{ ...step(i), fail: { ...fail, once: true, secret: 'Khumalo' } } as Step, between]), desk, more).filter((_x, i) => i % 2 === 0);
  r.forEach((x, i) => {
    expect.soft(!!x.threw || x.value?.statusCode >= 500, `${what}, ${JSON.stringify(tries[i])} failed: ${say(x)}`).toBe(true);
    for (const l of x.lines) for (const s of PRIVATE) expect.soft(l.text.toLowerCase(), `${what}: a log line`).not.toContain(s.toLowerCase());
  });
  return r;
}

test.describe("NH-467 HR's Today and the count in the menu (once, at 1280)", () => {
  test.describe.configure({ timeout: 300_000 });
  /** What the list says to the same person at the same moment, in Today's own words. */
  const fromList = (r: Played) => { const l = bodyOf(r); return { waiting: l.counts.hr, late: l.questions.filter((q: any) => q.late_days >= 1).length, first: l.questions.slice(0, 3).map((q: any) => [q.id, q.title, q.from, q.topic?.name ?? null, q.reply_by, q.late_days]) }; };
  const fromToday = (r: Played) => { const t = bodyOf(r); return { waiting: t.waiting, late: t.late, first: t.questions.map((q: any) => [q.id, q.title, q.from, q.topic, q.reply_by, q.late_days]) }; };
  const wait = (id: string, days: number, reply_by: string, more: Parameters<typeof made>[1] = {}) => made(id, { at: ago(days), words: `Asked in ${id}`, ...more, more: { reply_by, ...more.more } });
  const DESK: Row[] = [
    ...payTo('named-a', 'away-a'), ...standIns([{ away_id: 'away-a', person_id: 'standin-a', from: '2027-01-01', to: '2027-02-01', since: LONG_AGO }]),
    ...wait('q-of-hr', 30, '2026-12-14', { asker: 'hr-a' }), ...wait('q-shut', 29, '2026-12-15', { more: { limit: ['hradmin-a'] } }), ...wait('q-1', 9, '2027-01-05', { topic: PAY }), ...wait('q-2', 6, '2027-01-08', { asker: 'zodwa-a' }), ...wait('q-3', 5, '2027-01-11', { topic: PAY, asker: 'manager-a' }),
    ...wait('q-4', 3, '2027-01-12', { topic: topic('leave') }), ...wait('q-5', 2, '2027-01-13', { topic: PAY, asker: 'exhr-a' }), ...wait('q-6', 1, '2027-01-14', { asker: 'mandla-a' }), ...answered('q-theirs', { topic: PAY }), ...made('q-closed', { state: 'CLOSED', topic: PAY }),
  ];

  test("AC-7 The number, how many are late and the first three equal the list for the same person, without a word about what was left out", async () => {
    once();
    const people = [HR.hr, HR.two, HR.noRecord, WHO.named, WHO.standin];
    const r = run(people.flatMap((p): [Step][] => [[hrList(p)], [hrToday(p)]]), DESK);
    const got = people.map((p, i) => {
      const [list, now] = [r[2 * i]!, r[2 * i + 1]!];
      expect.soft(fromToday(now), p.name).toEqual(fromList(list));
      expect.soft(Object.keys(bodyOf(now)).sort(), `${p.name}: these fields and no other`).toEqual(['capped', 'late', 'questions', 'waiting']);
      for (const q of bodyOf(now).questions) expect.soft(Object.keys(q).sort(), p.name).toEqual(['from', 'id', 'late_days', 'reply_by', 'title', 'topic']);
      expect.soft(writes(now), `${p.name}: looking at Today is not opening a question`).toEqual([]);
      expect.soft(bodyOf(now).capped).toBe(false);
      return [bodyOf(now).waiting, bodyOf(now).late, bodyOf(now).questions.map((q: any) => q.id)];
    });
    expect(got, 'their own, those limited to others, and other topics are not in it').toEqual([[6, 2, ['q-1', 'q-2', 'q-3']], [8, 4, ['q-of-hr', 'q-shut', 'q-1']], [7, 3, ['q-of-hr', 'q-1', 'q-2']], [3, 1, ['q-1', 'q-3', 'q-5']], [3, 1, ['q-1', 'q-3', 'q-5']]]);
    expect(bodyOf(r[1]!).questions[0]).toMatchObject({ title: 'Asked in q-1', from: nameOf('sipho-a'), topic: 'Topic pay', reply_by: '2027-01-05', late_days: 6 });
  });

  test("AC-7 HR's stand-in counts exactly what their list shows while the person away is in HR, and is refused without the mark (NH-470)", async () => {
    once();
    const away = (more: Record<string, unknown>) => standIns([{ away_id: 'hr-a', person_id: 'manager-a', from: '2027-01-01', to: '2027-02-01', since: LONG_AGO, ...more } as Parameters<typeof standIns>[0][number]]);
    const desk = DESK.filter((x) => !String(x.sk).includes('STAND_INS'));
    const [list, now] = run([[hrList(WHO.manager)], [hrToday(WHO.manager)]], [...desk, ...away({ away_in_hr: true })]) as [Played, Played];
    expect(fromToday(now)).toEqual(fromList(list));
    expect([bodyOf(now).waiting, bodyOf(now).late, bodyOf(now).questions.map((q: any) => q.id)], 'what is for everyone in HR, not the question of the person away').toEqual([3, 1, ['q-2', 'q-4', 'q-6']]);
    for (const [what, more] of [['no mark', {}], ['marked, but not in HR now', { away_id: 'zodwa-a', away_in_hr: true }]] as const) expect.soft(statusOf(run([[hrToday(WHO.manager), 403]], [...desk, ...away(more)])[0]!), what).toBe(403);
  });

  test('AC-7 Somebody known by another name reads on Today as they read in the list', async () => {
    once();
    const desk = [...made('q-renamed', { asker: 'sipho2-a', topic: PAY })];
    const [now, list] = run([[hrToday(HR.hr)], [hrList(HR.hr)]], desk) as [Played, Played];
    const [mine] = bodyOf(now).questions;
    const theirs = bodyOf(list).questions.find((q: any) => q.id === 'q-renamed');
    expect(mine).toMatchObject({ id: 'q-renamed', from: theirs.from });
    expect(mine.from, 'the name they use, not the one in the books').not.toContain('Siphosethu');
  });

  test('AC-13 A record that cannot be read is a fault: never fewer names to look for, never "no email address"', async () => {
    once();
    const desk = [...answered(Q), { ...hrMessage(Q, ago(1), 'hr2'), by: 'thabo-a', by_name: 'Thabo Nkosi' }];
    for (const [what, step] of [['the names to look for', hrOne(HR.hr, Q, { fail: { op: 'Query', has: 'PERSON#thabo-a' } })], ['the person search', call(C.people, HR.hr, { query: { q: 'mandla' } }, { fail: { op: 'Query', has: 'PERSON#mandla-a' } })]] as const) {
      const [r] = play([step], desk) as [Played];
      expect.soft(brokeDown(r), `${what}: a fault, not ${say(r)}`).toBe(true);
    }
  });

  test('AC-7 Nothing waiting is a 0; more than two thousand is said to be more', async () => {
    once();
    expect(bodyOf(one(hrToday(HR.hr), 200, answered(Q)))).toEqual({ waiting: 0, late: 0, capped: false, questions: [] });
    const many = Array.from({ length: 2001 }, (_x, i) => made(`q-many-${String(i).padStart(4, '0')}`, { at: ago(3) })[0]!);
    const r = bodyOf(one(hrToday(HR.hr), 200, many));
    expect([r.waiting, r.capped]).toEqual([2000, true]);
  });

  test('AC-7 Limited, closed or answered a second ago while the list still runs behind: never among the three; the fourth takes the place', async () => {
    once();
    const head = (id: string) => DESK.find((x) => x.pk === pk(A, 'Q', id) && x.sk === 'HEAD')!;
    for (const [what, now] of [['limited to somebody else', { limit: ['hradmin-a'] }], ['answered', { state: 'EMPLOYEE', hr_last: 'reply', hr_pk: pk(A, 'STATE', 'EMPLOYEE') }], ['closed', { state: 'CLOSED', hr_pk: pk(A, 'STATE', 'CLOSED') }]] as const) {
      const [r] = run([[hrToday(HR.hr)]], DESK.map((x) => (x === head('q-1') ? { ...x, ...now, version: 2 } : x)), [], [head('q-1')]) as [Played];
      expect.soft(bodyOf(r).questions.map((q: any) => q.id), what).toEqual(['q-2', 'q-3', 'q-4']);
      if ('limit' in now) expect.soft(JSON.stringify(r.calls.filter((c) => c.op === 'Query' && /MSG#/.test(JSON.stringify(c.input)))), `${what}: its words are not even read`).not.toContain('q-1"');
    }
  });

  test('AC-7 Who has no list is refused: somebody only handed a question, an Administrator, an employee, a leaver', async () => {
    once();
    const desk = [...DESK, ...wait('q-handed', 1, '2027-01-14', { more: { handed_to: 'handed-a' } })];
    one(hrToday(HR.hr), 200, desk);
    for (const by of [WHO.handed, WHO.admin, WHO.sipho, WHO.manager, HR.left, HR.twice]) one(hrToday(by), 403, desk);
    one(hrToday(WHO.standin, { now: '2027-02-02T08:00:00.000Z' }), 403, desk);
  });

  test("AC-7 Company B with the same ids, straight after A on the same warm function, gets its own; rows with a wrong company are neither counted nor shown", async () => {
    once();
    const theirs = [...wait('q-1', 8, '2027-01-04', { tenant: B, topic: PAY, words: 'Protea asks' }), ...topics([{ ...PAY, answerers: [{ kind: 'person', id: 'named-b', since: LONG_AGO }] }], B)];
    const planted = wait('q-planted', 60, '2026-11-01', { words: 'PLANTED' }).map((x) => ({ ...x, tenant_id: B }));
    const [a, b, again, named] = run([[hrToday(HR.hr)], [hrToday(HR.twin)], [hrToday(HR.hr)], [hrToday(WHO.namedB)]], [...DESK, ...theirs, ...planted], [TWIN_RECORD]) as [Played, Played, Played, Played];
    expect(bodyOf(named), "company B's own person for the topic").toMatchObject({ waiting: 1, questions: [{ id: 'q-1' }] });
    expect(bodyOf(a)).toMatchObject({ waiting: 6, late: 2 });
    expect(bodyOf(b)).toMatchObject({ waiting: 1, late: 1, questions: [{ id: 'q-1', title: 'Protea asks', from: nameOf('sipho-b') }] });
    expect(bodyOf(again)).toEqual(bodyOf(a));
    // The same in the last read: the row the list points at belongs to somebody else by now.
    const [c] = run([[hrToday(HR.hr)]], DESK.map((x) => (x.pk === pk(A, 'Q', 'q-1') ? { ...x, tenant_id: B } : x)), [], [DESK.find((x) => x.pk === pk(A, 'Q', 'q-1') && x.sk === 'HEAD')!]) as [Played];
    expect(bodyOf(c).questions.map((q: any) => q.id)).toEqual(['q-2', 'q-3', 'q-4']);
  });

  test('AC-7 It asks for no record of an answerer: only the people of the three rows and the caller', async () => {
    once();
    const [r] = run([[hrToday(HR.hr)]], DESK) as [Played];
    const read = r.calls.filter((c) => /core-people/.test(String(c.input.TableName))).map((c) => JSON.stringify(c.input));
    for (const id of ['named-a', 'away-a', 'standin-a', 'exhr-a', 'mandla-a']) expect.soft(read.filter((t) => t.includes(`PERSON#${id}`)), id).toEqual([]);
  });

  test('AC-13 A failed read is a fault, never a 0', async () => {
    once();
    failsEverywhere("HR's Today", () => hrToday(HR.hr), DESK);
    failsEverywhere("a named person's Today", () => hrToday(WHO.named), DESK);
  });
});

test.describe("NH-467 The employee's Today (once, at 1280)", () => {
  test.describe.configure({ timeout: 300_000 });
  const hr = (at: string, more: Partial<Line> = {}): Line => ({ side: 'hr', at, ...more });
  const me = (at: string): Line => ({ side: 'asker', at });
  const EMP = (id: string, at: string, more: Partial<Line> = {}) => talk(id, [hr(at, more)], { changed: at, more: { hr_last: more.kind ?? 'reply' } });
  const closed = (id: string, lines: Line[], changed: string, by: 'hr' | 'asker' = 'hr', hr_last = 'reply') => talk(id, lines, { state: 'CLOSED', changed, more: { closed_by: by, hr_last } });
  const ids = (r: Played) => bodyOf(r).replied.map((x: any) => x.id);
  const seen = (desk: Row[], more: Partial<Step> = {}) => ids(run([[today(WHO.sipho, undefined, more)]], desk)[0]!);

  test('AC-10 The plain answer is `answers` and nothing more, and reads no question; any other word is refused', async () => {
    once();
    const desk = [...payTo('named-a'), ...EMP('q-r', ago(1)), ...EMP('q-n', ago(1)).map((x) => (x.sk === 'HEAD' ? { ...x, asker_id: 'named-a' } : x))];
    const [a, b] = run([[today(WHO.sipho, {})], [today(WHO.named, {})]], desk) as [Played, Played];
    expect([a, b].map(bodyOf)).toEqual([{ answers: false }, { answers: true }]);
    for (const r of [a, b]) expect(JSON.stringify(r.calls), 'no question is read').not.toMatch(/#ASKER#|by_person|#Q#/);
    expect(bodyOf(run([[today(WHO.named)]], desk)[0]!)).toEqual({ answers: true, replied: [] });
    for (const w of ['', 'all', 'Replied', 'replied,answers']) one(today(WHO.sipho, { with: w }), 400, desk);
  });

  test('AC-10 What shows: a reply, a question back, a reply on a question HR closed; and what does not', async () => {
    once();
    const cases: [string, Row[], boolean][] = [
      ['a reply', EMP('q', ago(1)), true], ['a question back', EMP('q', ago(1), { kind: 'ask' }), true], ['a reply, and HR closed it', closed('q', [hr(ago(2))], ago(1)), true],
      ['closed by the employee', closed('q', [hr(ago(2))], ago(1), 'asker'), false], ['with HR', talk('q', [hr(ago(2)), me(ago(1))], { state: 'WAITING', changed: ago(1), more: { hr_last: 'reply' } }), false],
      ['the employee wrote last, then HR closed it', closed('q', [hr(ago(3)), me(ago(2))], ago(1)), false], ['a question back that HR then closed', closed('q', [hr(ago(2), { kind: 'ask' })], ago(1), 'hr', 'ask'), false],
      ['a reply almost 14 days old', EMP('q', ago(14, -1)), true], ['a reply a minute past 14 days', EMP('q', ago(14, 1)), false], ['15 days', EMP('q', ago(15)), false], ['a question back after 30 days', EMP('q', ago(30), { kind: 'ask' }), true],
      ['replied 12 days ago, closed yesterday', closed('q', [hr(ago(12))], ago(1)), true], ['replied 16 days ago, closed 6 days ago', closed('q', [hr(ago(16))], ago(6)), false],
      ['a question back, then a reply', talk('q', [hr(ago(5), { kind: 'ask' }), me(ago(4)), hr(ago(1))], { changed: ago(1), more: { hr_last: 'reply' } }), true],
    ];
    for (const [what, desk, shown] of cases) expect.soft(seen(desk), what).toEqual(shown ? ['q'] : []);
  });

  test('AC-10 What a card holds: id, title, kind, the first words and the moment', async () => {
    once();
    const long = `Hello Sipho. ${'Your payslip is sent on the last working day of the month and you will find it under My documents, '.repeat(2)}good luck.`;
    const desk = [
      ...talk('q-1', [hr(ago(9), { words: 'An older reply' }), me(ago(8)), hr(ago(1), { words: long })], { changed: ago(1), words: '\n  When is it sent?\nPlease.', more: { hr_last: 'reply', handed_to: 'named-a', limit: ['hr-a'] } }),
      ...EMP('q-2', ago(2), { kind: 'ask', words: 'Which month?' }), ...EMP('q-3', ago(3), { words: 'x'.repeat(150) }),
    ];
    const [a, b, c] = bodyOf(run([[today(WHO.sipho)]], desk)[0]!).replied;
    expect(b, 'exactly these').toEqual({ id: 'q-2', title: 'Asked in q-2', kind: 'ask', words: 'Which month?', at: ago(2) });
    expect(a).toMatchObject({ id: 'q-1', title: 'When is it sent?', kind: 'reply', at: ago(1) });
    expect(Object.keys(a).sort()).toEqual(['at', 'id', 'kind', 'title', 'words']);
    expect(a.words.endsWith('\u2026')).toBe(true);
    const cut = a.words.slice(0, -1).trimEnd();
    expect(cut.length <= 100 && cut.length > 85, `cut near 100: ${cut.length}`).toBe(true);
    expect(long.startsWith(`${cut} `), 'at a space').toBe(true);
    expect([c.words.length <= 101, c.words.length > 90, c.words.endsWith('\u2026')], 'one long word is cut too').toEqual([true, true, true]);
    const fits = 'y'.repeat(49) + ' ' + 'z'.repeat(50);
    expect(bodyOf(run([[today(WHO.sipho)]], EMP('q', ago(1), { words: fits }))[0]!).replied[0].words, 'a hundred fits').toBe(fits);
  });

  test('AC-10 At most three, the newest reply first, also when its question is the oldest or a closed one moved ahead', async () => {
    once();
    const old = talk('q-old', [hr(ago(0, 30))], { at: ago(200), changed: ago(0, 30), more: { hr_last: 'reply' } });
    const four = ['a', 'b', 'c', 'd'].flatMap((n, i) => talk(`q-${n}`, [hr(ago(7 + i))], { at: ago(10 + i), changed: ago(7 + i), more: { hr_last: 'reply' } }));
    expect(seen([...four, ...old]), 'an old question answered today comes first').toEqual(['q-old', 'q-a', 'q-b']);
    // Closed today, its reply is ten days old: three others with newer replies come before it.
    const late = closed('q-late', [hr(ago(10))], ago(0, 5));
    const three = ['e', 'f', 'g'].flatMap((n, i) => EMP(`q-${n}`, ago(1 + i)));
    expect(seen([...late, ...three])).toEqual(['q-e', 'q-f', 'q-g']);
    expect(seen([...late, ...three.slice(0, 6)])).toEqual(['q-e', 'q-f', 'q-late']);
    // What can be told from the row is not read further; and it stops once three are certain.
    const quiet = [...made('q-wait'), ...closed('q-asker', [hr(ago(2))], ago(1), 'asker'), ...closed('q-ask', [hr(ago(2), { kind: 'ask' })], ago(1), 'hr', 'ask'), ...EMP('q-past', ago(20))];
    const [r] = run([[today(WHO.sipho)]], [...three, ...four, ...quiet]) as [Played];
    const read = r.calls.filter((c) => c.op === 'Query' && !c.input.IndexName).map((c) => JSON.stringify(c.input)).join('\n');
    for (const id of ['q-wait', 'q-asker', 'q-ask', 'q-past', 'q-b', 'q-c', 'q-d']) expect.soft(read, `${id}: no message is read`).not.toContain(`#Q#${id}"`);
  });

  test("AC-10 Never somebody else's: another employee, company B with the same ids, planted rows; whatever is asked", async () => {
    once();
    const mine = EMP('q-1', ago(2), { words: 'For Sipho' });
    const [head, first, back] = EMP('q-planted', ago(1), { words: 'PLANTED' }) as [Row, Row, Row];
    const desk = [
      ...mine, ...talk('q-zodwa', [hr(ago(1))], { asker: 'zodwa-a', changed: ago(1), more: { hr_last: 'reply' } }), ...talk('q-1', [hr(ago(1), { words: 'For Protea' })], { tenant: B, changed: ago(1), more: { hr_last: 'reply' } }),
      { ...head, tenant_id: B }, first, back, ...EMP('q-wrong-asker', ago(1)).map((x) => (x.sk === 'HEAD' ? { ...x, asker_id: 'zodwa-a' } : x)),
      // A newer message of company B's lies under Sipho's own question.
      { ...hrMessage('q-1', ago(0, 5), 'zz', A, 'PLANTED'), tenant_id: B },
    ];
    const twinB = human(B, 'sipho-a');
    const sameSub = { ...WHO.siphoB, sub: 'sub-sipho-a' };
    const query = { with: 'replied', person_id: 'zodwa-a', id: 'q-zodwa', tenant_id: B, asker: 'zodwa-a' };
    const [a, b, c, d] = run([[today(WHO.sipho)], [today(sameSub)], [today(WHO.sipho, query)], [today(WHO.zodwa)]], [...desk, ...talk('q-1b', [hr(ago(1), { words: 'For Protea too' })], { tenant: B, asker: 'sipho-a', changed: ago(1), more: { hr_last: 'reply' } })], [twinB]) as [Played, Played, Played, Played];
    expect(bodyOf(a).replied).toEqual([{ id: 'q-1', title: 'Asked in q-1', kind: 'reply', words: 'For Sipho', at: ago(2) }]);
    expect(bodyOf(b).replied.map((x: any) => x.words), "company B's person of the same id and sign-in").toEqual(['For Protea too']);
    expect(bodyOf(c)).toEqual(bodyOf(a));
    expect(ids(d)).toEqual(['q-zodwa']);
  });

  test('AC-10 Not open to staff, left, or no record: refused as before, with and without the word', async () => {
    once();
    const desk = EMP('q-1', ago(1));
    expect(bodyOf(one(today(WHO.sipho), 200, desk)).replied, 'open: there is a reply to refuse').toHaveLength(1);
    for (const query of [{}, { with: 'replied' }, { with: 'nothing' }] as Record<string, string>[]) {
      expect.soft(bodyOf(one(today(WHO.sipho, query), 403, [...desk, ...open(A, false)])).error).toBe('NOT_OPEN');
      one(today(WHO.left, query), 403, desk);
    }
  });

  test('AC-13 A failed read is a fault, never an empty list', async () => {
    once();
    failsEverywhere("the employee's Today", () => today(WHO.sipho), [...EMP('q-1', ago(1)), ...EMP('q-2', ago(2), { kind: 'ask' })]);
    const [r] = play([today(WHO.sipho, {}, { fail: { op: 'Query', has: 'by_person' } })], EMP('q-1', ago(1))) as [Played];
    expect(statusOf(r), 'and the plain one, which the menu asks, never fails with it').toBe(200);
    expect(bodyOf(one(today(WHO.sipho), 200, EMP('q-1', ago(1)))).replied, 'nothing failed: the reply').toHaveLength(1);
  });
});

test.describe('NH-467 What the other answers say now (once, at 1280)', () => {
  test.describe.configure({ timeout: 300_000 });

  test('AC-12 HR sees whether the reply was saved and may be; the names to look for only when it may; somebody outside HR and the employee never', async () => {
    once();
    const from = { asker: 'sipho2-a', topic: PAY } as const;
    const desk = [
      ...payTo('named-a'), ...answered('q-can', from), ...answered('q-saved', { ...from, more: { saved_answer: true } }), ...answered('q-limited', { ...from, more: { limit: ['hr-a', 'named-a'] } }), ...made('q-quiet', from),
      ...made('q-asked', { ...from, state: 'EMPLOYEE', more: { hr_last: 'ask' } }), { ...hrMessage('q-asked', ago(1)), kind: 'ask' },
    ];
    const idsOf = ['q-can', 'q-saved', 'q-limited', 'q-quiet', 'q-asked'];
    const sipho2 = { ...WHO.sipho, sub: 'sub-sipho2-a' };
    const all = run([...idsOf.map((id): [Step] => [hrOne(HR.hr, id)]), ...idsOf.map((id): [Step] => [hrOne(WHO.named, id)]), ...idsOf.map((id): [Step] => [call(C.one, sipho2, { id })])], desk);
    const [mine, theirs, his] = [all.slice(0, 5), all.slice(5, 10), all.slice(10)];
    expect(mine.map((r) => [bodyOf(r).saved_answer, bodyOf(r).can.save_answer, 'names_to_check' in bodyOf(r)])).toEqual([[false, true, true], [true, false, false], [false, false, false], [false, false, false], [false, false, false]]);
    const FIELDS = ['saved_answer', 'save_answer', 'names_to_check', 'added_by', 'cannot_reach', 'has_list'];
    for (const [who, list] of [['outside HR', theirs], ['the employee', his]] as const) list.forEach((r, i) => { for (const f of FIELDS) expect.soft(String(r.value.body), `${who}, ${idsOf[i]}: ${f}`).not.toContain(`"${f}"`); });
    for (const r of mine) for (const f of ['added_by', 'cannot_reach']) expect.soft(bodyOf(r), 'an ordinary question').not.toHaveProperty(f);
    // The first name on the record too, which the name on the page hides.
    for (const n of ['Siphosethu', 'Sipho', 'van Wyk']) expect.soft(bodyOf(mine[0]!).names_to_check, n).toContain(n);
  });

  test('AC-12 The names to look for: everybody who wrote, by record or by the name kept, and the fallback when the record is gone', async () => {
    once();
    const lines = [{ ...hrMessage('q', ago(1), 'h2', A, 'By Zodwa'), by: 'zodwa-a', by_name: 'Somebody Old' }, { ...hrMessage('q', ago(1, -1), 'h3', A, 'No record'), by: null, by_name: 'Lindiwe Sithole' }];
    const desk = [...answered('q', { asker: 'mandla-a' }), ...lines];
    const [r, gone] = [bodyOf(one(hrOne(HR.hr, 'q'), 200, desk, [human(A, 'zodwa-a', { first_name: 'Zodwa', last_name: 'Mthembu' })])), bodyOf(run([[hrOne(HR.hr, 'q', { remove: { core_people: [{ pk: pk(A, 'PERSON', 'mandla-a'), sk: 'PROFILE' }] } })]], desk.map((x) => (x['by'] === 'mandla-a' ? { ...x, by_name: 'Mandla D' } : x)))[0]!)];
    const all = r.names_to_check.join(' | ');
    for (const n of ['Mandla', 'Dlamini', 'Zodwa', 'Mthembu', 'Lindiwe Sithole', nameOf('hr-a').split(' ')[1]!]) expect.soft(all, n).toContain(n);
    expect(r.names_to_check.every((n: unknown) => typeof n === 'string' && n.trim() !== ''), 'only real names').toBe(true);
    if (gone.person?.name) expect(gone.names_to_check.join(' | '), 'the name the page falls back to').toContain(gone.person.name);
  });

  test('AC-12 A question HR added says who added it and whether the person can be reached now, to whoever may answer; never the address', async () => {
    once();
    const add = (person_id: string, n: number) => addIt(HR.hr, { person_id, topic_id: 'pay', request_id: `reach-467-${n}` });
    const steps: [Step, number?][] = [];
    for (const [i, id] of ['mandla-a', 'thabo-a', 'sipho-a'].entries()) steps.push([add(id, i), 201], [call(C.hrOne, HR.two, { id: '{{q:id}}' })], [call(C.hrOne, WHO.named, { id: '{{q:id}}' })]);
    // Mandla gets an email address, and later a sign-in too: the line goes away by itself.
    const [m1, m2] = [human(A, 'mandla-a', { user_sub: undefined }), human(A, 'mandla-a')];
    steps.push([add('mandla-a', 0)], [call(C.hrOne, HR.two, { id: '{{q:id}}' }, { put: { core_people: [m1] } })], [call(C.hrOne, HR.two, { id: '{{q:id}}' }, { put: { core_people: [m2] } })]);
    const r = run(steps, payTo('named-a')).map(bodyOf);
    const line = (b: any) => [b.added_by, b.cannot_reach];
    expect([1, 2, 4, 5, 7, 8].map((i) => line(r[i]))).toEqual([['no_email'], ['no_email'], ['no_sign_in'], ['no_sign_in'], [null], [null]].map(([c]) => [nameOf('hr-a'), c]));
    expect([line(r[10])[1], line(r[11])[1]], 'worked out now, not when it was added').toEqual(['no_sign_in', null]);
    for (const i of [2, 5, 8]) for (const f of ['saved_answer', 'save_answer', 'names_to_check']) expect.soft(JSON.stringify(r[i]), `outside HR: ${f}`).not.toContain(`"${f}"`);
  });

  test("AC-12 The employee's own ordinary question is as it was, but for `kind` where HR asked something", async () => {
    once();
    const desk = [...talk('q-1', [{ side: 'hr', at: ago(3), kind: 'ask' }, { side: 'asker', at: ago(2) }, { side: 'hr', at: ago(1) }], { changed: ago(1), more: { hr_last: 'reply', saved_answer: true, first_reply_at: ago(1), handed_to: 'named-a' } })];
    const b = bodyOf(one(call(C.one, WHO.sipho, { id: 'q-1' }), 200, desk));
    expect(Object.keys(b).sort()).toEqual(['after_send', 'asked_at', 'changed_at', 'closed_by', 'extra', 'hr_last', 'id', 'messages', 'readers', 'reply_by', 'reply_days', 'seen', 'state', 'title', 'topic', 'version']);
    expect(b.messages.map((m: any) => [m.side, m.kind]), 'only the question back is marked').toEqual([['asker', undefined], ['hr', 'ask'], ['asker', undefined], ['hr', undefined]]);
    for (const m of b.messages) expect(Object.keys(m).filter((k) => k !== 'kind').sort()).toEqual(['at', 'files', 'id', 'name', 'side', 'words']);
  });

  test('AC-12 The person search says whether somebody has an email address, never the address', async () => {
    once();
    const find = (q: string) => bodyOf(one(call(C.people, HR.hr, { query: { q } }), 200)).people;
    expect(find('Mandla').map((p: any) => [p.person_id, p.sign_in, p.has_email])).toEqual([['mandla-a', false, false]]);
    expect(find('Thabo')[0]).toMatchObject({ sign_in: false, has_email: true });
    expect(find('Siphosethu')[0]).toMatchObject({ sign_in: true, has_email: true });
    expect(Object.keys(find('Thabo')[0]).sort()).toEqual(['department', 'has_email', 'job_title', 'name', 'person_id', 'sign_in']);
  });
});

// ================================================================================================ AC-15 (after merge, on the test system)

test.describe('NH-467 On the test system (after merge, once, at 1280)', () => {
  // Three sign-ins through the app, one look at the start page, some fifteen short calls. Every id is the same each night, so nothing piles up but two messages.
  test.describe.configure({ timeout: 600_000 });

  test('AC-15 @pepla-dev Marula Foods: HR adds a question for the Packing employee, who writes back and sees the reply on Today; the reply is kept as a draft; the shop\'s HR never finds it', async ({ page, signIn }, testInfo) => {
    test.skip(!ON_DEV, 'Runs on pepla-dev, after merge.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once, at 1280.');
    const api = devEmployeesApi();
    type Reply = { status: number; body: any };
    /** Signs in through the app and gives that person's calls and names. The browser stays signed in. */
    const signInAs = async (prefix: string) => {
      const login = { email: process.env[`${prefix}_EMAIL`] ?? '', password: process.env[`${prefix}_PASSWORD`] ?? '' };
      expect(!!login.email && !!login.password, `the ${prefix} sign-in is loaded (load-e2e-logins.py)`).toBe(true);
      const token = watchIdToken(page);
      await signIn.open();
      await signIn.signInAs(login);
      await expect.poll(token, { message: `${prefix}: the sign-in hands over an ID token`, timeout: 60_000 }).not.toBe('');
      const claims = JSON.parse(Buffer.from(token().split('.')[1]!, 'base64url').toString('utf8')) as Record<string, string>;
      const headers = { Authorization: `Bearer ${token()}`, 'content-type': 'application/json' }; // still works for its hour after signing out
      const by = async (method: string, path: string, data?: unknown): Promise<Reply> => {
        const r = await page.request.fetch(`${api}/v1/help-desk${path}`, { method, headers, ...(data === undefined ? {} : { data }) });
        return { status: r.status(), body: await r.json().catch(() => null) };
      };
      return { by, name: [claims['given_name'], claims['family_name']].filter(Boolean).join(' ') };
    };
    const away = async () => { await signOutInApp(page); await page.context().clearCookies(); };
    const tell = (r: Reply) => `${r.status} ${JSON.stringify(r.body)}`;
    const shop = await signInAs('E2E_HR_SHOP');
    await away();
    const hr = await signInAs('E2E_HR_FACTORY');
    await away();
    const packer = await signInAs('E2E_EMP_FACTORY');
    await expect(page).toHaveURL('/start', { timeout: 60_000 });

    // 1. HR adds it, without a topic: NH-469's test changes Marula's topics at the same time. Later nights get the same question back.
    const stamp = Date.now().toString(36);
    const title = 'NH-467 check: when does the next payslip come?';
    const people = await hr.by('GET', `/people?q=${encodeURIComponent(packer.name)}`);
    expect(people.status, tell(people)).toBe(200);
    const them = people.body.people.filter((p: any) => p.sign_in);
    expect(them.length, `one person called ${packer.name} who can sign in`).toBe(1);
    const added = await hr.by('POST', '/hr/questions', { request_id: 'nh467-nightly-question', person_id: them[0].person_id, words: `${title}\nMade by the check on the test system.`, topic_id: null, answered_by: null });
    expect([200, 201], `HR adds it: ${tell(added)}`).toContain(added.status);
    const id = String(added.body.id);

    // 2. The employee writes back: whatever the last night left, it is with HR now.
    const mine = await packer.by('GET', `/questions/${id}`);
    expect(mine.status, `it is the employee's question: ${tell(mine)}`).toBe(200);
    expect(typeof mine.body.added_by, 'and says who added it').toBe('string');
    const back = await packer.by('POST', `/questions/${id}/reply`, { request_id: `nh467-${stamp}-back`, words: `Still waiting (${stamp}).`, seen: mine.body.seen });
    expect([back.status, back.body?.state], tell(back)).toEqual([200, 'WAITING']);

    // 3. HR has it in the list and in the count. The list runs a moment behind.
    await expect(async () => {
      const list = await hr.by('GET', `/hr/questions?q=${encodeURIComponent('NH-467 check')}`);
      expect(list.body?.questions?.map((x: any) => x.id), tell(list)).toContain(id);
      const [now, all] = [await hr.by('GET', '/hr/today'), await hr.by('GET', '/hr/questions')];
      expect(now.status, tell(now)).toBe(200);
      expect(now.body.waiting, 'the count is the list\'s').toBe(all.body.counts.hr);
      expect(now.body.waiting).toBeGreaterThan(0);
    }).toPass({ timeout: 60_000 });

    // 4. HR replies; the employee sees it on Today.
    const open = await hr.by('GET', `/hr/questions/${id}`);
    const words = `It comes on the 25th (${stamp}).`;
    const reply = await hr.by('POST', `/hr/questions/${id}/reply`, { request_id: `nh467-${stamp}-reply`, version: open.body?.version, words });
    expect([reply.status, reply.body?.state], tell(reply)).toEqual([200, 'EMPLOYEE']);
    await expect(async () => {
      await page.goto('/start');
      const card = page.locator('main pp-card').filter({ hasText: words });
      await expect(card).toContainText(title, { timeout: 8_000 });
      await expect(card.getByRole('link', { name: 'Read the reply' })).toHaveAttribute('href', `/ask-hr/questions/${id}`);
    }).toPass({ timeout: 60_000 });

    // 5. A draft, never published; the same one every night. The day to check it again is a year on, so it is never in the past.
    const day = new Date(Date.now() + 2 * 3_600_000 + 365 * 86_400_000).toISOString().slice(0, 10);
    const draft = await hr.by('POST', '/hr/items', {
      request_id: 'nh467-nightly-answer', from_question: id, kind: 'question', title: 'NH-467 check: when is payday?', words: 'On the 25th. Made by the check on the test system.', topic_id: 'letters', audience: { kind: 'hr' }, review_on: day,
    });
    expect([200, 201], `the draft: ${tell(draft)}`).toContain(draft.status);
    expect(draft.body?.state, tell(draft)).toBe('DRAFT');
    expect(JSON.stringify(draft.body), 'nothing says which question it came from').not.toContain(id);
    const after = await hr.by('GET', `/hr/questions/${id}`);
    expect([after.body?.saved_answer, after.body?.can?.save_answer], tell(after)).toEqual([true, false]);

    // 6. The shop's HR.
    const missing = await shop.by('GET', '/hr/questions/q-nothing-here');
    expect(missing.status, tell(missing)).toBe(404);
    for (const r of [await shop.by('GET', `/hr/questions/${id}`), await shop.by('POST', '/hr/items', {
      request_id: `nh467-${stamp}-shop`, from_question: id, kind: 'question', title: 'Not theirs', words: 'Not theirs', topic_id: 'letters', audience: { kind: 'hr' }, review_on: day,
    })]) expect([r.status, r.body], "the shop's HR").toEqual([404, missing.body]);
  });
});
