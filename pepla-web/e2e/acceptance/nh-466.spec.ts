import { ON_DEV, expect, test } from './support/fixtures';
import * as mine from './support/nh-465/world';
import {
  A, ASK, B, HIDDEN, LEAVE, LETTERS, NEW_BANK, NOTE, NOW, OLD, PAY, REPLY, WHO, answer, answered, askBack, assign, bodyOf, by, changes, close, crew, events, headOf, hrSaid, human, ids, isOpening, limit, list, nameOf, note, noteRow, notes, one, openedRow, pk, play, q, reply,
  saved, say, seven, standIns, statusOf, topic, topics, under, withReaders, writes, type Played, type Q, type Step, type Topic,
} from './support/nh-466/world';
import { devEmployeesApi, watchIdToken } from './support/nh-411/company-name';
import { FACTORY } from './support/nh-459/seed';
import { signOutInApp } from './support/nh-459/world';
import type { Caller, Row } from './support/nh-458/world';

/**
 * NH-466 (HD-09, red): HR sees the questions, replies, asks back, writes notes, hands over and limits. Spec onboarding-cards/specs/NH-466.md (round 2 PASS;
 * its notes N-1 and N-2 are in here). What these tests pin beyond the spec is in cards/nh-466.md (T-466.n). This file: the eight server calls, AC-1 to
 * AC-18, run once, at 1280, before merge, with no browser (support/nh-466/play.mjs). The employee's side is asked of helpDeskMe itself, and who may read
 * a question of the one call that opens it. The pages (AC-19 to AC-23) are in nh-466-page.spec.ts. The test system (AC-24) is at the end of this file.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the functions.');

// ---------------------------------------------------------------- what holds for every answer
const PLANTED = [...Object.values(HIDDEN), NEW_BANK, 'Planted'];
/** Also a part of a number: its last four or its first six figures. */
const PARTS = [HIDDEN.id_number, HIDDEN.tax_number, HIDDEN.bank_account, NEW_BANK].flatMap((n) => [n.slice(-4), n.slice(0, 6)]);
const FIELDS = /"(handed_to|asker_id|by|by_sub|user_sub|sub|what|expires_at|topic_since|waiting_since|first_reply_at|source|event|before|after|new_value|manager_id|maker_sub|(hr_|person_|day_)?(pk|sk)|tenant_id)"\s*:|"limit"\s*:\s*\[/;
const RAW = /sub-[a-z]|@nh458\.example|@nh466\.example|TENANT#|ten_[ab]458|MARK-OF-/;
const BROKEN = /^InternalServerError$/;
const brokeDown = (r: Played) => (r.threw ? BROKEN.test(r.threw.name) : r.value?.statusCode >= 500);
function always(results: Played[], secret: string[] = []): void {
  const bad: string[] = [];
  for (const r of results.flatMap((x) => (x.crossed ? [x, x.crossed] : [x]))) {
    if (!r.value && !r.threw) continue;
    if (r.threw && !BROKEN.test(r.threw.name)) bad.push(`threw ${r.threw.name}: ${r.threw.message}`);
    if (!r.threw && Object.entries(r.value?.headers ?? {}).find(([k]) => k.toLowerCase() === 'cache-control')?.[1] !== 'no-store') bad.push(`no "no-store" on ${r.value?.statusCode}`);
    for (const c of r.calls) {
      const input = JSON.stringify(c.input);
      if (c.ai || c.service === 'network' || c.service === 'sqs' || c.service === 'eventbridge') bad.push(`called ${c.service} ${c.op}`);
      if (c.op === 'GetItem' && /#Q#[^"]*".*"HEAD"/.test(input) && (c.input as any).ConsistentRead !== true) bad.push('a question judged on a row that may be old');
      if (c.error === 'AccessDeniedException') bad.push(`the role refuses ${c.op} ${input.slice(0, 300)}`);
      if (c.write && !/help-desk/.test(input)) bad.push(`wrote outside the help desk table: ${c.service} ${c.op}`);
      if (c.write && /#MAIL"|MAIL#|#STATS"/.test(input)) bad.push('wrote an email or a month row');
      if (c.op === 'Query' && /core-people/.test(input) && /new_value|bank|id_number|tax_number|salary|phone|address|email|proof|guard|birth/.test(input)) bad.push(`asked for a field it may not: ${input.slice(0, 300)}`);
    }
    if (r.mostReads > 40) bad.push(`${r.mostReads} reads at once`);
    if (r.value?.statusCode >= 400 && r.value.statusCode < 500 && changes(r).length) bad.push(`a refused call wrote: ${changes(r).map((c) => c.op).join(', ')}`);
    const text = String(r.value?.body ?? '');
    for (const re of [FIELDS, RAW]) if (re.test(text)) bad.push(`an answer holds ${re.exec(text)![0]}`);
    for (const p of [...PLANTED, ...PARTS]) if (text.includes(p)) bad.push(`an answer holds "${p}"`);
    for (const l of r.lines) for (const s of [...PLANTED, 'TENANT#', 'sub-', 'Khumalo', 'Topic ', 'Crew ', 'Paperless', 'Words of', REPLY, ASK, NOTE, 'zebra7', '-a"', ...secret]) if (l.text.toLowerCase().includes(s.toLowerCase())) bad.push(`a log line holds "${s}": ${l.text.slice(0, 200)}`);
  }
  expect([...new Set(bad)], 'what holds for every answer').toEqual([]);
}
/** Runs a story; each step answers what is asked for (200 when nothing is). */
function run(steps: [Step, number?][], desk: Row[] = [], people: Row[] = [], secret: string[] = []): Played[] {
  const r = play(steps.map(([s]) => s), desk, people);
  r.forEach((x, i) => { const [s, want] = steps[i]!; if (s.event && statusOf(x) !== (want ?? 200)) throw new Error(`step ${i + 1} should answer ${want ?? 200}: ${say(x)}\n${x.lines.map((l) => l.text).join('\n').slice(0, 800)}`); });
  always(r, secret);
  return r;
}
const only = (steps: [Step, number?], desk: Row[] = [], people: Row[] = []): Played => run([steps], desk, people)[0]!;
const sorted = (xs: string[]) => [...xs].sort();
const said = (r: Played): string[] => (bodyOf(r).messages ?? []).map((m: any) => m.words);
const sast = (day: string, time: string) => new Date(`${day}T${time}+02:00`).toISOString();
const many = (n: number, make: (i: number) => Row[]): Row[] => Array.from({ length: n }, (_x, i) => make(i)).flat();
const minute = (i: number, day = '2027-01-04') => new Date(Date.parse(`${day}T06:00:00.000Z`) + i * 60_000).toISOString();
const PAY_NAMED = answered({ pay: [by.name('named-a')] });

test.describe('NH-466 The eight calls (helpDeskHr, once, at 1280)', () => {
  test.describe.configure({ timeout: 300_000 });

  // ================================================================================================ AC-1

  test('AC-1 Three tabs: what waits for HR and for the employee with the longest wait first, closed with the newest first, ties by id; counts of the first two; one row holds these fields', async () => {
    once();
    const desk = [
      ...q('w2', { at: minute(2) }), ...q('w1', { at: minute(1), topic: LETTERS, words: '\n  A letter for my bank \nand more' }), ...q('w0b', { at: minute(0) }), ...q('w0a', { at: minute(0) }),
      ...q('e1', { state: 'EMPLOYEE', at: minute(5), changed: minute(50), topic: null }), ...q('e2', { state: 'EMPLOYEE', at: minute(1), changed: minute(60), more: { hr_last: 'ask' } }), ...q('c1', { state: 'CLOSED', changed: minute(70) }), ...q('c2', { state: 'CLOSED', changed: minute(80), more: { closed_by: 'hr' } }),
    ];
    const [usual, hr, employee, closed] = run([[list(WHO.hr)], [list(WHO.hr, { tab: 'hr' }, { pageSize: 1 })], [list(WHO.hr, { tab: 'employee' }, { pageSize: 1 })], [list(WHO.hr, { tab: 'closed' }, { pageSize: 1 })]], desk) as [Played, Played, Played, Played];
    expect(bodyOf(usual), 'no tab asked for: what waits for HR').toEqual(bodyOf(hr));
    expect([hr, employee, closed].map(ids)).toEqual([['w0a', 'w0b', 'w1', 'w2'], ['e1', 'e2'], ['c2', 'c1']]);
    for (const r of [hr, employee, closed]) expect(bodyOf(r).counts, 'the counts, whatever the tab').toEqual({ hr: 4, employee: 2 });
    expect([hr, employee, closed].map((r) => bodyOf(r).total)).toEqual([4, 2, 2]);
    const line = (r: Played, id: string) => bodyOf(r).questions.find((x: any) => x.id === id);
    expect(line(hr, 'w1'), 'a later card may add a field; what may never be in an answer is looked for in every one').toMatchObject({
      id: 'w1', title: 'A letter for my bank', from: nameOf('sipho-a'), topic: { id: 'letters', name: 'Topic letters' }, answered_by: { kind: 'hr', id: null, name: null }, asked_at: minute(1), reply_by: '2027-01-12', late_days: 0, state: 'WAITING', hr_last: null, closed_by: null, changed_at: minute(1), limited: false,
    });
    expect([line(employee, 'e1').topic, line(employee, 'e1').hr_last, line(employee, 'e2').hr_last, line(employee, 'e1').changed_at], 'with the employee').toEqual([null, 'reply', 'ask', minute(50)]);
    expect([line(closed, 'c1').closed_by, line(closed, 'c2').closed_by], 'who closed it').toEqual(['asker', 'hr']);
    for (const r of [usual, hr, employee, closed]) expect(writes(r), 'the list writes nothing').toEqual([]);
  });

  test('AC-1 20 a page, over many small pages of the database; past the end is the last page; a wrong tab, search or page is refused; 2,000 is the most', async () => {
    once();
    const r = run([[list(WHO.hr, {}, { pageSize: 7 })], [list(WHO.hr, { page: '2' }, { pageSize: 7 })], [list(WHO.hr, { page: '3' }, { pageSize: 7 })], [list(WHO.hr, { page: '99' })], [list(WHO.hr, { tab: 'closed', page: '4' })], [list(WHO.hr, { tab: 'mine' }), 400], [list(WHO.hr, { q: 'x' }), 400], [list(WHO.hr, { q: 'x'.repeat(61) }), 400], [list(WHO.hr, { q: 'x'.repeat(60) })]],
      many(45, (i) => q(`q${String(i).padStart(3, '0')}`, { at: minute(i) })));
    const all = Array.from({ length: 45 }, (_x, i) => `q${String(i).padStart(3, '0')}`);
    expect(r.slice(0, 5).map(ids)).toEqual([all.slice(0, 20), all.slice(20, 40), all.slice(40), all.slice(40), []]);
    expect(r.slice(0, 4).map((x) => [bodyOf(x).total, bodyOf(x).page, bodyOf(x).counts.hr])).toEqual([[45, 1, 45], [45, 2, 45], [45, 3, 45], [45, 3, 45]]);
    expect(r.slice(5, 8).map((x) => bodyOf(x))).toEqual([{ error: 'INVALID_FIELD', field: 'tab' }, { error: 'INVALID_FIELD', field: 'q' }, { error: 'INVALID_FIELD', field: 'q' }]);
    const big = many(2001, (i) => q(`q${String(i).padStart(4, '0')}`, { at: minute(i) }).slice(0, 1));
    const [full, exact, unseen] = [big, big.slice(0, 2000), [...big.slice(0, 2000), ...q('mine', { asker: 'hr-a' })]].map((desk) => only([list(WHO.hr, {}, { quiet: true })], desk)) as [Played, Played, Played];
    expect([full, exact, unseen].map((x) => [bodyOf(x).counts.hr, bodyOf(x).capped]), 'more than 2,000; just 2,000; and one more that this person may not see').toEqual([[2000, true], [2000, false], [2000, false]]);
  });

  test('AC-1 Filters by topic, by nobody\'s topic and by who answers, alone and together; the choices are those of the tab; the counts do not move', async () => {
    once();
    const desk = [
      ...answered({ pay: [by.name('named-a')], letters: [by.group('g1')] }), ...crew({ g1: [['member-a']] }),
      ...q('p1', { at: minute(1) }), ...q('p2', { at: minute(2), handed: 'handed-a' }), ...q('l1', { at: minute(3), topic: LETTERS }), ...q('l2', { at: minute(4), topic: LETTERS, handed: 'handed-a' }), ...q('n1', { at: minute(5), topic: null }), ...q('e1', { state: 'EMPLOYEE', topic: LEAVE }),
    ];
    const cases: [Record<string, string>, string[]][] = [
      [{}, ['p1', 'p2', 'l1', 'l2', 'n1']], [{ topic: 'pay' }, ['p1', 'p2']], [{ topic: 'none' }, ['n1']], [{ topic: 'leave' }, []], [{ answered_by: 'person:named-a' }, ['p1']], [{ answered_by: 'person:handed-a' }, ['p2', 'l2']], [{ answered_by: 'group:g1' }, ['l1']],
      [{ answered_by: 'person:handed-a', topic: 'letters' }, ['l2']], [{ answered_by: 'group:g1', topic: 'pay' }, []], [{ answered_by: 'person:zodwa-a' }, []], [{ topic: 'letters', q: 'l2' }, ['l2']],
    ];
    const r = run(cases.map(([query]) => [list(WHO.hr, query)] as [Step]), desk);
    r.forEach((x, i) => {
      const [query, want] = cases[i]!;
      expect.soft([ids(x), bodyOf(x).total], JSON.stringify(query)).toEqual([want, want.length]);
      expect.soft(bodyOf(x).counts, `${JSON.stringify(query)}: the counts are of everything`).toEqual({ hr: 5, employee: 1 });
      const { topics: t, answered_by: a } = bodyOf(x).choices;
      expect.soft(sorted(t.filter((y: any) => y.id && y.id !== 'none').map((y: any) => `${y.id}=${y.name}`)), `${JSON.stringify(query)}: topics to choose`).toEqual(['letters=Topic letters', 'pay=Topic pay']);
      expect.soft(sorted(a.map((y: any) => `${y.kind}:${y.id}=${y.name}`)), `${JSON.stringify(query)}: answerers to choose`).toEqual([`group:g1=Crew g1 a`, `person:handed-a=${nameOf('handed-a')}`, `person:named-a=${nameOf('named-a')}`]);
    });
  });

  test('AC-1 Late is counted in days of South Africa: 0 on the day itself until midnight, then 1, and 5; only while it waits for HR', async () => {
    once();
    const at = (day: string, time: string): Step => list(WHO.hr, {}, { now: sast(day, time) });
    const desk = [...q('q1', { reply_by: '2027-01-12' }), ...q('q2', { reply_by: '2027-01-12', state: 'EMPLOYEE' }), ...q('q3', { reply_by: '2027-01-12', state: 'CLOSED' })];
    const r = run([[at('2027-01-11', '12:00:00')], [at('2027-01-12', '23:59:59')], [at('2027-01-13', '00:00:00')], [at('2027-01-17', '08:00:00')], [one(WHO.hr)], [list(WHO.hr, { tab: 'employee' })], [list(WHO.hr, { tab: 'closed' })], [one(WHO.hr, 'q2')]], desk);
    expect(r.slice(0, 4).map((x) => bodyOf(x).questions[0].late_days)).toEqual([0, 0, 1, 5]);
    expect(bodyOf(r[4]!).late_days, 'the question itself').toBe(5);
    expect([bodyOf(r[5]!).questions[0].late_days, bodyOf(r[6]!).questions[0].late_days, bodyOf(r[7]!).late_days], 'not when it is with the employee, nor closed').toEqual([0, 0, 0]);
  });

  /** One question each, with who is named, and what must stand under "Answered by": kind, name, and the group's people. */
  const LATER = '2027-01-08T08:00:00.001Z';
  const EVERYONE = ['hr', null, undefined];
  type Named = [what: string, desk: Row[], want: unknown[]];
  const person = (id: string) => ['person', nameOf(id), undefined];
  const NAMINGS: Named[] = [
    ['nobody is named', q('q1'), EVERYONE],
    ['no topic', [...PAY_NAMED, ...q('q1', { topic: null })], EVERYONE],
    ['the topic\'s person', [...PAY_NAMED, ...q('q1')], person('named-a')],
    ['handed to somebody goes before the topic\'s person', [...PAY_NAMED, ...q('q1', { handed: 'handed-a' })], person('handed-a')],
    ['handed to somebody who has left', [...PAY_NAMED, ...q('q1', { handed: 'left-a' })], ['nobody', null, undefined]],
    ['handed to somebody who lost their sign-in', q('q1', { handed: 'nosignin-a' }), ['nobody', null, undefined]],
    ['the topic\'s person was named after the question came in', [...answered({ pay: [by.name('named-a', LATER)] }), ...q('q1')], EVERYONE],
    ['somebody of HR was named after the question came in: they can read it, but not as the one named', [...answered({ pay: [by.name('hrtwo-a', LATER)] }), ...q('q1')], EVERYONE],
    ['somebody of HR was named before it', [...answered({ pay: [by.name('hrtwo-a')] }), ...q('q1')], person('hrtwo-a')],
    ['the topic\'s person is the one who asks', [...answered({ pay: [by.name('sipho-a')] }), ...q('q1')], EVERYONE],
    ['the topic\'s person has left', [...answered({ pay: [by.name('left-a')] }), ...q('q1')], EVERYONE],
    ['the topic\'s person cannot sign in', [...answered({ pay: [by.name('nosignin-a')] }), ...q('q1')], EVERYONE],
    ['a limit without the topic\'s person', [...PAY_NAMED, ...q('q1', { limit: ['hr-a'] })], ['limited', null, undefined]],
    ['a limit with the topic\'s person', [...PAY_NAMED, ...q('q1', { limit: ['hr-a', 'named-a'] })], person('named-a')],
    ['a limit, and nobody named', q('q1', { limit: ['hr-a'] }), ['limited', null, undefined]],
    ['a group: only who was in it before the question, still works here and did not ask it', [...answered({ pay: [by.group('g1')] }), ...crew({ g1: [['member-a'], ['second-a', LATER], ['left-a'], ['nosignin-a'], ['sipho-a']] }), ...q('q1')], ['group', 'Crew g1 a', [nameOf('member-a')]]],
    ['a group nobody of whom may read it', [...answered({ pay: [by.group('g1')] }), ...crew({ g1: [['second-a', LATER], ['left-a'], ['sipho-a']] }), ...q('q1')], EVERYONE],
    ['a group named after the question', [...answered({ pay: [by.group('g1', LATER)] }), ...crew({ g1: [['member-a']] }), ...q('q1')], EVERYONE],
    ['a limit with one of the group', [...answered({ pay: [by.group('g1')] }), ...crew({ g1: [['member-a'], ['second-a']] }), ...q('q1', { limit: ['hr-a', 'second-a'] })], ['group', 'Crew g1 a', [nameOf('second-a')]]],
    ['a stand-in is not the one who answers', [...answered({ pay: [by.name('away-a', LATER)] }), ...standIns([{ away_id: 'away-a', person_id: 'standin-a', from: '2027-01-01', to: '2027-01-31', since: '2026-12-01T08:00:00.000Z' }]), ...q('q1')], EVERYONE],
  ];
  test('AC-1 "Answered by": handed over, the topic\'s person or group, limited, everyone in HR or nobody yet; it never names somebody who cannot open the question as the one named, and what the employee is told names nobody else', async () => {
    once();
    const everybody = Object.values(WHO).filter((w) => w.tenant === A && w.person && !w.groups.includes('hr_staff'));
    for (const [what, desk, want] of NAMINGS) {
      const r = run([[list(WHO.hr)], [one(WHO.hr)], [mine.one(WHO.sipho, 'q1')]], desk);
      const inList = bodyOf(r[0]!).questions[0].answered_by;
      const inside = bodyOf(r[1]!).answered_by;
      expect.soft([inList.kind, inList.name], `${what}: in the list`).toEqual(want.slice(0, 2));
      expect.soft([inside.kind, inside.name, inside.members], `${what}: in the question`).toEqual(want);
      const told = bodyOf(r[2]!).readers;
      expect.soft(bodyOf(r[1]!).readers, `${what}: HR reads what the employee is told`).toEqual(told);
      const limited = bodyOf(r[1]!).limited; // on a limit the employee is told of people, never of a group
      for (const name of limited ? inside.members ?? (inside.name ? [inside.name] : []) : inside.name ? [inside.name] : []) expect.soft(told.names, `${what}: the employee is told of them too`).toContain(name);
      const open = play(everybody.map((w) => one(w, 'q1', { quiet: true })), desk);
      const can = everybody.filter((_w, i) => statusOf(open[i]!) === 200).map((w) => nameOf(w.person!));
      for (const name of [...(inside.kind === 'person' ? [inside.name] : []), ...(inside.members ?? [])]) if (!name.includes('Hr')) expect.soft(can, `${what}: ${name} can really open it`).toContain(name);
    }
  });

  test('AC-1 Who stands in today is named with who they stand in for, only while they may read this question', async () => {
    once();
    const at = (from: string, to: string, more: Q = {}, since = '2026-12-01T08:00:00.000Z') => [...answered({ pay: [by.name('away-a')] }), ...standIns([{ away_id: 'away-a', person_id: 'standin-a', from, to, since }]), ...q('q1', { at: '2027-01-11T06:00:00.000Z', ...more })];
    const them = [{ name: nameOf('standin-a'), for: nameOf('away-a') }];
    for (const [what, desk, want] of [
      ['today is the first day', at('2027-01-11', '2027-01-20'), them], ['today is the last day', at('2027-01-01', '2027-01-11'), them], ['from tomorrow', at('2027-01-12', '2027-01-20'), []], ['until yesterday', at('2027-01-01', '2027-01-10'), []],
      ['made after the question came in', at('2027-01-01', '2027-01-20', {}, '2027-01-11T06:30:00.000Z'), []], ['a limit without them', at('2027-01-01', '2027-01-20', { limit: ['hr-a'] }), []], ['they asked it', at('2027-01-01', '2027-01-20', { asker: 'standin-a' }), []],
    ] as [string, Row[], unknown][]) {
      const r = play([one(WHO.hr), one(WHO.standin)], desk);
      expect.soft(bodyOf(r[0]!).answered_by.stand_ins, what).toEqual(want);
      expect.soft(statusOf(r[1]!) === 200, `${what}: and they can open it, or not`).toBe((want as unknown[]).length > 0);
    }
  });

  test('AC-1 Search: every typed word starts a word of the name, the topic or the first message, capitals and accents aside; nothing else is searched', async () => {
    once();
    const desk = [
      ...q('bank', { at: minute(1), words: 'My bank wants a l\u00e9tter.\nIt is for a home-loan.' }), ...q('zod', { at: minute(2), asker: 'zodwa-a', topic: LEAVE, words: 'Three days in May' }), ...q('none', { at: minute(3), topic: null, words: 'Riverbank walk' }),
      hrSaid('zod', minute(5), 'The bank said yes'), noteRow('zod', 'n1', 'hr', 'bank note'), ...q('done', { state: 'CLOSED', words: 'bank bank' }),
    ];
    const cases: [string, string[]][] = [['bank', ['bank']], ['BANK LETTER', ['bank']], ['let ban', ['bank']], ['l\u00e9t', ['bank']], ['loan', ['bank']], ['khumalozod', ['zod']], ['zodwa', []], ['leave', ['zod']], ['vusi may', ['zod']], ['bank may', []], ['  riverb  ', ['none']], ['topic', ['bank', 'zod']], ['yes', []], ['note', []]];
    const r = run(cases.map(([typed]) => [list(WHO.hr, { q: typed })] as [Step]), desk, [], ['riverb', 'khumalozod']);
    cases.forEach(([typed, want], i) => expect.soft([ids(r[i]!), bodyOf(r[i]!).total, bodyOf(r[i]!).searched_all, bodyOf(r[i]!).counts.hr], `"${typed}"`).toEqual([want, want.length, true, 3]));
  });

  test('AC-1 A search looks through the first 300 after the filters, and says when there were more', async () => {
    once();
    const n = (i: number) => `q${String(i).padStart(3, '0')}`;
    const desk = many(302, (i) => q(n(i), { at: minute(i), topic: i === 0 ? LEAVE : PAY, words: i >= 300 || i === 0 ? 'Needle here' : 'Hay' }));
    const r = run([[list(WHO.hr, { q: 'needle' }, { quiet: true })], [list(WHO.hr, { q: 'needle', topic: 'pay' }, { quiet: true })], [list(WHO.hr, { q: 'hay' }, { quiet: true })], [list(WHO.hr, { q: 'hay', page: '2' }, { quiet: true })]], desk);
    expect(r.map((x) => [ids(x).length, bodyOf(x).total, bodyOf(x).searched_all])).toEqual([[1, 1, false], [1, 1, false], [20, 299, false], [20, 299, false]]);
    expect([ids(r[0]!), ids(r[1]!)], 'the 300 first of what the filter leaves').toEqual([[n(0)], [n(300)]]);
    expect(bodyOf(only([list(WHO.hr, { q: 'needle', topic: 'pay' }, { quiet: true })], desk.slice(0, 602))).searched_all, 'just 300').toBe(true);
    for (const x of r) expect(x.mostReads, 'at most 20 of a kind at once').toBeLessThanOrEqual(40);
  });

  // ================================================================================================ AC-2

  test('AC-2 A limited question leaves no trace in the list for HR who is not on it, a named person and a group member: no row, count, total, choice, page or search result', async () => {
    once();
    const named = [...answered({ pay: [by.name('named-a')], letters: [by.group('g1')] }), ...crew({ g1: [['member-a'], ['second-a']] })];
    const plain = [...many(21, (i) => q(`p${String(i).padStart(2, '0')}`, { at: minute(i + 10) })), ...q('l1', { topic: LETTERS }), ...q('e1', { state: 'EMPLOYEE' }), ...q('c1', { state: 'CLOSED' })];
    const on = { limit: ['hrtwo-a', 'zodwa-a'] };
    const hidden = [
      ...q('x1', { at: minute(1), asker: 'zodwa-a', words: 'Secret platypus', ...on, limit: ['hrtwo-a'] }), ...q('x2', { at: minute(2), topic: LEAVE, words: 'Secret platypus', handed: 'zodwa-a', ...on }), ...q('x3', { at: minute(3), topic: LETTERS, words: 'Secret platypus', ...on }),
      ...q('x4', { state: 'EMPLOYEE', words: 'Secret platypus', ...on }), ...q('x5', { state: 'CLOSED', words: 'Secret platypus', ...on }),
    ];
    const asks = (w: Caller): Step[] => [{}, { page: '2' }, { tab: 'employee' }, { tab: 'closed' }, { topic: 'leave' }, { answered_by: 'person:zodwa-a' }, { q: 'platypus' }, { q: 'zodwa' }, { q: 'topic' }].map((query) => list(w, query as Record<string, string>, { quiet: true }));
    for (const w of [WHO.hr, WHO.named, WHO.member]) {
      const [without, withThem] = [[...named, ...plain], [...named, ...plain, ...hidden]].map((desk) => play(asks(w), desk));
      always(withThem!);
      withThem!.forEach((r, i) => expect.soft(answer(r), `${w.name}, look ${i + 1}: exactly as if it were not there`).toEqual(answer(without![i]!)));
    }
    const seen = play(asks(WHO.hr2), [...named, ...plain, ...hidden]);
    expect(ids(seen[6]!), 'somebody on the limit does see them').toEqual(['x1', 'x2', 'x3']);
  });

  test('AC-2 By address a limited question answers exactly as one that is not there: 404 for HR on all seven calls and for a named person on the five they may make, 403 for somebody it was only handed to', async () => {
    once();
    const desk = [...PAY_NAMED, ...q('q1', { limit: ['hrtwo-a'], words: 'Secret platypus' })];
    for (const [w, want] of [[WHO.hr, [404, 404, 404, 404, 404, 404, 404]], [WHO.named, [404, 404, 404, 404, 404, 403, 403]], [WHO.handed, [403, 403, 403, 403, 403, 403, 403]], [WHO.hrAdmin, [404, 404, 404, 404, 404, 404, 404]]] as [Caller, number[]][]) {
      const [there, missing] = [play(seven(w).map(([, s]) => s), desk), play(seven(w, 'nothing').map(([, s]) => s), desk)];
      always(there);
      expect.soft(there.map(statusOf), `${w.name}: the answers`).toEqual(want);
      there.forEach((r, i) => expect.soft([answer(r), writes(r)], `${w.name}, ${seven(w)[i]![0]}: the same words as for a missing one, nothing recorded`).toEqual([answer(missing[i]!), []]));
    }
  });

  test('AC-2 While the list index still shows the question as it was, a question limited a moment ago gives no row, title, name or search result, and no search total', async () => {
    once();
    const before = [...q('x1', { at: minute(1), asker: 'zodwa-a', words: 'Secret platypus' }), ...q('x2', { at: minute(2), words: 'Secret platypus' })];
    const now = [...q('x1', { at: minute(1), asker: 'zodwa-a', words: 'Secret platypus', limit: ['hrtwo-a'], version: 2 }), ...q('x2', { at: minute(2), words: 'Secret platypus', limit: ['hrtwo-a'], version: 2 })];
    const lag = [headOf(before), before[2]!];
    const desk = [...PAY_NAMED, ...now, ...q('q1', { words: 'An open one' })];
    for (const w of [WHO.hr, WHO.named]) {
      const r = run([[list(w, {}, { lag })], [list(w, { q: 'platypus' }, { lag })], [list(w, { q: 'khumalozodwa' }, { lag })], [list(w, { q: 'open' }, { lag })], [list(w)]], desk);
      expect.soft(r.map(ids), `${w.name}: only the open one`).toEqual([['q1'], [], [], ['q1'], ['q1']]);
      expect.soft([1, 2, 3].map((i) => bodyOf(r[i]!).total), `${w.name}: a search total does not tell`).toEqual([0, 0, 1]);
      for (const x of r) expect.soft(String(x.value.body), `${w.name}: no word or name of it`).not.toMatch(/platypus|Zodwa/);
      expect.soft([bodyOf(r[4]!).total, bodyOf(r[4]!).counts.hr], `${w.name}: once the index has caught up, no trace at all`).toEqual([1, 1]);
      // The question row is read again, and judged, before its words are read.
      for (const x of r.slice(0, 3)) expect.soft(x.calls.filter((c) => c.op === 'Query' && /"MSG#/.test(JSON.stringify(c.input)) && /#Q#x/.test(JSON.stringify(c.input))), `${w.name}: its words are not even read`).toEqual([]);
    }
  });

  // ================================================================================================ AC-3

  test('AC-3 The list and its counts hold exactly what a person can open: HR, somebody named, in a group, standing in; and only handed one, an employee, a manager and an Administrator get no list', async () => {
    once();
    const since = '2027-01-06T08:00:00.000Z';
    const [before, after] = ['2027-01-05T08:00:00.000Z', '2027-01-07T08:00:00.000Z'];
    const desk = [
      ...answered({ pay: [by.name('named-a', since), by.name('away-a')], letters: [by.group('g1')] }), ...crew({ g1: [['member-a', since], ['hr-a']] }), ...standIns([{ away_id: 'away-a', person_id: 'standin-a', from: '2027-01-06', to: '2027-01-31', since }]),
      ...(['WAITING', 'EMPLOYEE', 'CLOSED'] as const).flatMap((state) => [before, after].flatMap((at, i) => [PAY, LETTERS, LEAVE, null].flatMap((t) => q(`${state[0]}-${t?.id ?? 'none'}-${i}`, { state, at, topic: t })))),
      ...q('own-hr', { asker: 'hr-a' }), ...q('own-named', { asker: 'named-a', at: after }), ...q('given', { topic: LEAVE, handed: 'named-a', at: before }), ...q('given2', { topic: LEAVE, handed: 'handed-a', at: before }), ...q('shut', { limit: ['named-a', 'hrtwo-a'], at: after }), ...q('shut2', { limit: ['hrtwo-a'], at: after }),
    ];
    const all = [...new Set(desk.filter((x) => x.sk === 'HEAD').map((x) => String(x['question_id'])))];
    for (const [w, size] of [[WHO.hr, 27], [WHO.hr2, 30], [WHO.hrAdmin, 28], [WHO.paperless, 28], [WHO.named, 6], [WHO.member, 3], [WHO.standin, 5]] as [Caller, number][]) {
      const r = run([...['hr', 'employee', 'closed'].flatMap((tab) => ['1', '2'].map((page) => [list(w, { tab, page }, { quiet: true })] as [Step]))], desk);
      const tabs = [0, 2, 4].map((i) => [...new Set([...ids(r[i]!), ...ids(r[i + 1]!)])]);
      const can = play(all.map((id) => one(w, id, { quiet: true })), desk).flatMap((x, i) => (statusOf(x) === 200 ? [all[i]!] : []));
      expect.soft(sorted(tabs.flat()), `${w.name}: the list is what they can open`).toEqual(sorted(can));
      expect.soft(can.length, `${w.name}: how many`).toBe(size);
      expect.soft([bodyOf(r[0]!).counts, tabs.map((_t, i) => bodyOf(r[i * 2]!).total)], `${w.name}: the counts`).toEqual([{ hr: tabs[0]!.length, employee: tabs[1]!.length }, tabs.map((t) => t.length)]);
    }
    for (const w of [WHO.handed, WHO.zodwa, WHO.manager, WHO.admin, WHO.exhr]) expect.soft(answer(only([list(w), 403], desk)), `${w.name} has no list`).toEqual([403, { error: 'Forbidden' }]);
  });

  // ================================================================================================ AC-4

  test('AC-4 The employee never gets a word, name, count or date of a note, an event or an opening, before and after; somebody outside HR gets only their own notes', async () => {
    once();
    const day = '2027-01-10';
    const planted: Row[] = [noteRow('q1', 'n1', 'hrtwo', 'Zebra7 first', A, { by_name: 'Zebra7 Writer' }), noteRow('q1', 'ev', 'hrtwo', '', A, { event: 'handed', before: 'zebra7-before', after: 'zebra7-after', words: undefined }), { ...openedRow('q1', 'hrtwo', day), name: 'Zebra7 Reader' }];
    const seen = (w: Caller): Step[] => [mine.list(w), mine.one(w, 'q1'), mine.form(w), mine.privateOnes(w)];
    const [bare, full] = [[], planted].map((more) => run([...seen(WHO.sipho).map((s) => [s] as [Step]), [note(WHO.hr)], [note(WHO.named, { request_id: 'note-00002', words: 'Zebra7 of the named one' })], ...seen(WHO.sipho).map((s) => [s] as [Step]), [mine.reply(WHO.sipho, { seen: '{{one:seen}}' }, {}, 'q1')], [mine.outcome(WHO.sipho, { version: 2 }, {}, 'q1')]], [...PAY_NAMED, ...q('q1'), ...more]));
    [0, 1, 2, 3].forEach((i) => expect(bodyOf(full![i]!), 'before and after a note, nothing the employee gets has moved').toEqual(bodyOf(full![i + 6]!)));
    [0, 1, 2, 3, 6, 7, 8, 9, 10, 11].forEach((i) => {
      expect(bodyOf(full![i]!), 'with or without what HR keeps, the same answer').toEqual(bodyOf(bare![i]!));
      expect(String(full![i]!.value.body)).not.toMatch(/zebra7|"notes?"|"opened"|2027-01-09|2027-01-10/i);
      expect(full![i]!.calls.filter((c) => /#QHR#/.test(JSON.stringify(c.input))), 'the employee\'s function does not ask for them').toEqual([]);
    });
    const [hr, named, handed] = run([[one(WHO.hr)], [one(WHO.named)], [one(WHO.handed, 'q2')]], [
      ...PAY_NAMED, ...q('q1'), noteRow('q1', 'n1', 'hr', 'Of HR'), noteRow('q1', 'n2', 'named', 'Of the named one'), noteRow('q1', 'n3', 'second', 'Of a namesake', A, { by_name: nameOf('named-a') }), noteRow('q1', 'n4', 'named', 'Of nobody known', A, { by_sub: undefined }), noteRow('q1', 'n5', 'hr', '', A, { event: 'limited', words: undefined }),
      ...q('q2', { handed: 'handed-a' }), noteRow('q2', 'n1', 'hr', 'Of HR'),
    ]) as [Played, Played, Played];
    const words = (r: Played) => bodyOf(r).notes.map((n: any) => n.words).sort();
    expect(words(hr), 'HR reads them all, and no event').toEqual(['Of HR', 'Of a namesake', 'Of nobody known', 'Of the named one']);
    expect([words(named), words(handed)], 'somebody outside HR reads their own').toEqual([['Of the named one'], []]);
    expect(bodyOf(named).notes[0], 'a note').toEqual({ id: 'n2', name: nameOf('named-a'), at: '2027-01-09T08:00:00.000Z', words: 'Of the named one' });
  });

  test('AC-4 A note is one row, whoever writes it and in any state; the question does not move; HR without a record writes under the name in the token, never the email', async () => {
    once();
    for (const [w, name, person, state] of [[WHO.hr, nameOf('hr-a'), 'hr-a', 'WAITING'], [WHO.named, nameOf('named-a'), 'named-a', 'EMPLOYEE'], [WHO.paperless, 'Norma Paperless', null, 'CLOSED'], [WHO.nameless, null, null, 'WAITING']] as [Caller, string | null, string | null, 'WAITING' | 'EMPLOYEE' | 'CLOSED'][]) {
      const desk = [...PAY_NAMED, ...q('q1', { state, version: 4 })];
      const r = only([note(w, { words: `  ${NOTE}\n` })], desk);
      expect.soft(notes(r), `${w.name}: the row`).toEqual([{ pk: pk(A, 'QHR', 'q1'), sk: expect.stringMatching(/^NOTE#2027-01-11T07:14:00\.000Z#./), tenant_id: A, note_id: expect.any(String), by: person, by_sub: w.sub, by_name: name, at: NOW, words: NOTE }]);
      expect.soft(saved(r), `${w.name}: the question has not moved`).toEqual(headOf(desk.slice(1)));
      expect.soft(bodyOf(r).notes, `${w.name}: it is in the answer`).toEqual([{ id: notes(r)[0].note_id, name, at: NOW, words: NOTE }]);
      const sent = under(r, 'ONCE#');
      expect.soft(sent.map((x) => x.sk), `${w.name}: remembered for a day`).toEqual(['ONCE#hr-note-00001']);
      expect.soft(sent[0]['expires_at'], `${w.name}: one day`).toBe(Math.floor(Date.parse(NOW) / 1000) + 86_400);
      const spare = Object.entries(sent[0]).filter(([k]) => !['pk', 'sk', 'tenant_id', 'expires_at'].includes(k)).map(([, v]) => v);
      for (const v of spare) expect.soft([notes(r)[0].note_id, NOW], `${w.name}: only the note's id and moment, where the employee's function can read`).toContain(v);
    }
  });

  // ================================================================================================ AC-5, AC-6

  test('AC-5 Outside HR gets less, on every call and in a 409: the short person, no openings, nobody to choose, no colleague\'s note; and the rest is not read', async () => {
    once();
    const desk = [
      ...answered({ pay: [by.name('named-a'), by.name('away-a')] }), ...standIns([{ away_id: 'away-a', person_id: 'standin-a', from: '2027-01-01', to: '2027-01-31', since: '2026-12-01T08:00:00.000Z' }]), ...q('q1', { handed: 'handed-a', version: 3 }), noteRow('q1', 'n1', 'hr', 'Colleague says'), openedRow('q1', 'hrtwo', '2027-01-10'),
    ];
    for (const w of [WHO.named, WHO.handed, WHO.standin]) {
      const calls: [string, Step, number][] = [
        ['open', one(w), 200], ['open, asking whom to choose', withReaders(w), 200], ['reply', reply(w, { version: 3 }), 200], ['the same reply again', reply(w, { version: 3 }), 200], ['a late reply', reply(w, { version: 3, request_id: 'reply-0002' }), 409], ['a late question', askBack(w, { version: 3 }), 409], ['note', note(w), 200], ['a late close', close(w, { version: 3 }), 409], ['the same note again', note(w), 200], ['ask back', askBack(w, { version: 4 }), 200], ['close', close(w, { version: 5 }), 200], ['closed already', close(w, { version: 5 }), 200],
      ];
      const r = run(calls.map(([, s, n]) => [s, n]), desk);
      r.forEach((x, i) => {
        const what = `${w.name}, ${calls[i]![0]}`;
        const got = statusOf(x) === 409 ? bodyOf(x).question : bodyOf(x);
        expect.soft(got.person, `${what}: the person`).toEqual({ name: nameOf('sipho-a'), job_title: 'Job of sipho-a', department: 'Packing' });
        expect.soft([got.opened, got.choose, JSON.stringify(got).includes('Colleague')], `${what}: nothing of HR's`).toEqual([undefined, undefined, false]);
        expect.soft([got.can?.limit, got.can?.assign], `${what}: may not hand over or limit`).toEqual([false, false]);
        expect.soft(x.calls.filter((c) => /REQ#|manager_name|start_date|work_type|begins_with.*"OPEN#/.test(JSON.stringify(c.input)) && !c.write), `${what}: not read either`).toEqual([]);
        expect.soft(x.calls.filter((c) => c.op === 'ListUsersInGroup'), `${what}: who is in HR is not looked up`).toEqual([]);
      });
    }
  });

  test('AC-6 HR gets these facts and no others, and the open change requests by id and kind; no hidden number, whole or in part, in any answer, and none asked for', async () => {
    once();
    const more: Row = { ...mine.human(A, 'zodwa-a', { ...HIDDEN, job_title: undefined, department: undefined, preferred_name: 'Zodi' }) };
    const r = run([[one(WHO.hr)], [withReaders(WHO.hr)], [reply(WHO.hr)], [askBack(WHO.hr), 409], [note(WHO.hr)], [assign(WHO.hr, { version: 2, person_id: 'handed-a' })], [limit(WHO.hr, { version: 3, people: ['hr-a'] })], [close(WHO.hr, { version: 4 })], [list(WHO.hr, { tab: 'closed' })], [one(WHO.hr, 'q2')], [list(WHO.hr, { q: 'khumalosipho', tab: 'closed' })]], [...q('q1'), ...q('q2', { asker: 'zodwa-a' })], [more]);
    const facts = { person_id: 'sipho-a', name: nameOf('sipho-a'), job_title: 'Job of sipho-a', department: 'Packing', manager_name: 'Boss-a', start_date: '2024-03-01', work_type: 'Permanent', requests: [{ id: 'req-bank-a', type: 'bank_account' }, { id: 'req-address-a', type: 'address' }] };
    for (const i of [0, 1, 2, 4, 5, 6, 7]) expect.soft(bodyOf(r[i]!).person, `answer ${i + 1}`).toEqual(facts);
    expect(bodyOf(r[3]!).question.person, 'in a 409 too').toEqual(facts);
    expect(bodyOf(r[9]!).person, 'what is not known is null').toEqual({ person_id: 'zodwa-a', name: 'Zodi', job_title: null, department: null, manager_name: null, start_date: null, work_type: null, requests: [] });
  });

  test('AC-6 Somebody with no record, or who has left: the question still opens, and nothing of the record is given', async () => {
    once();
    const r = run([[one(WHO.hr)], [one(WHO.hr, 'q2')], [list(WHO.hr)], [reply(WHO.hr)], [one(WHO.hr, 'q3')]], [...q('q1', { asker: 'ghost-a' }), ...q('q2', { asker: 'left-a' }), ...q('q3', { asker: 'sipho-b' })], [mine.human(A, 'left-a', { status: 'LEFT', manager_name: 'Boss-a', start_date: '2024-03-01', work_type: 'Permanent' })]);
    const none = { job_title: null, department: null, manager_name: null, start_date: null, work_type: null, requests: [] };
    expect(bodyOf(r[0]!).person).toMatchObject({ name: null, ...none });
    expect(bodyOf(r[1]!).person, 'left').toMatchObject(none);
    expect(bodyOf(r[4]!).person, 'another company\'s person').toMatchObject({ name: null, ...none });
    expect([said(r[0]!), said(r[3]!)]).toEqual([['Words of q1'], ['Words of q1', REPLY]]);
    expect(sorted(ids(r[2]!))).toEqual(['q1', 'q2', 'q3']);
  });

  // ================================================================================================ AC-7

  const WORDS_READ = /"(MSG#|NOTE#|REQ#)/;
  const firstRead = (r: Played) => r.calls.findIndex((c) => !c.write && c.op === 'Query' && WORDS_READ.test(JSON.stringify(c.input)));
  const recorded = (r: Played) => r.calls.findIndex((c) => isOpening(c) && !c.error);

  test('AC-7 The first opening of a day is recorded before a word is read, the second adds nothing, the next day in South Africa adds one; HR sees them newest first', async () => {
    once();
    const at = (day: string, time: string) => ({ now: sast(day, time) });
    const r = run([[one(WHO.hr, 'q1', at('2027-01-11', '09:00:00'))], [one(WHO.hr, 'q1', at('2027-01-11', '23:59:00'))], [one(WHO.named, 'q1', at('2027-01-11', '23:59:30'))], [one(WHO.hr, 'q1', at('2027-01-12', '00:00:10'))], [one(WHO.paperless, 'q1', at('2027-01-12', '08:00:00'))], [one(WHO.nameless, 'q1', at('2027-01-12', '09:00:00'))]], [...PAY_NAMED, ...q('q1')]);
    for (const [i, x] of r.entries()) expect.soft([recorded(x) >= 0 || i === 1, firstRead(x) > r[i]!.calls.findIndex(isOpening)], `opening ${i + 1}: written, then read`).toEqual([true, true]);
    expect(under(r[1]!, 'OPEN#'), 'once a day, with the first moment').toEqual([{ pk: pk(A, 'QHR', 'q1'), sk: 'OPEN#hr-a#2027-01-11', tenant_id: A, person_id: 'hr-a', name: nameOf('hr-a'), at: sast('2027-01-11', '09:00:00') }]);
    expect(under(r[5]!, 'OPEN#').map((x) => [x.sk, x.person_id, x.name])).toEqual([
      ['OPEN#hr-a#2027-01-11', 'hr-a', nameOf('hr-a')], ['OPEN#hr-a#2027-01-12', 'hr-a', nameOf('hr-a')], ['OPEN#named-a#2027-01-11', 'named-a', nameOf('named-a')], ['OPEN#s-sub-nameless-a#2027-01-12', null, null], ['OPEN#s-sub-paperless-a#2027-01-12', null, 'Norma Paperless'],
    ]);
    expect(bodyOf(r[5]!).opened).toEqual([
      { name: null, at: sast('2027-01-12', '09:00:00') }, { name: 'Norma Paperless', at: sast('2027-01-12', '08:00:00') }, { name: nameOf('hr-a'), at: sast('2027-01-12', '00:00:10') }, { name: nameOf('named-a'), at: sast('2027-01-11', '23:59:30') }, { name: nameOf('hr-a'), at: sast('2027-01-11', '09:00:00') },
    ]);
  });

  /** The six other calls, as somebody's first contact: a good one, and one with an old version where there is one. */
  const first = (w: Caller): [string, Step, number][] => [
    ['reply', reply(w, { version: 3 }), 200], ['ask back', askBack(w, { version: 3 }), 200], ['note', note(w), 200], ['close', close(w, { version: 3 }), 200], ['late reply', reply(w), 409], ['late ask back', askBack(w), 409], ['late close', close(w), 409],
    ...(w.groups.includes('hr_staff') ? [['hand over', assign(w, { version: 3, person_id: 'handed-a' }), 200], ['limit', limit(w, { version: 3, people: [w.person!, 'hrtwo-a'] }), 200], ['late hand over', assign(w, { person_id: 'handed-a' }), 409], ['late limit', limit(w, { people: [w.person!] }), 409]] as [string, Step, number][] : []),
  ];
  test('AC-7 Every other call, and a 409 that shows the question, records its caller before a message is read; if that cannot be written, no word is given, and the same request again answers with one change saved', async () => {
    once();
    const desk = [...PAY_NAMED, ...q('q1', { version: 3, state: 'EMPLOYEE', words: 'Secret platypus' })];
    for (const w of [WHO.hr, WHO.named]) {
      for (const [what, step, want] of first(w)) {
        const good = only([step, want], desk);
        expect.soft(under(good, 'OPEN#').map((x) => x.sk), `${w.name}, ${what}: recorded`).toEqual([`OPEN#${w.person}#2027-01-11`]);
        expect.soft(recorded(good) >= 0 && recorded(good) < firstRead(good), `${w.name}, ${what}: before a word is read`).toBe(true);
        const [broken, again] = play([{ ...step, fail: { op: 'PutItem', table: 'help_desk', has: 'OPEN#', once: true } }, step], desk) as [Played, Played];
        always([broken, again]);
        expect.soft([brokeDown(broken), JSON.stringify([broken.value ?? null]).includes('platypus')], `${w.name}, ${what}: it could not be written, so no question`).toEqual([true, false]);
        expect.soft(firstRead(broken), `${w.name}, ${what}: and no word was read`).toBe(-1);
        const sentTwiceIsLate = want === 409;
        expect.soft(statusOf(again), `${w.name}, ${what}: the same request again`).toBe(sentTwiceIsLate ? 409 : 200);
        expect.soft([saved(again).version, under(again, 'MSG#').length, notes(again).length, events(again).length], `${w.name}, ${what}: one change saved`).toEqual([saved(good).version, under(good, 'MSG#').length, notes(good).length, events(good).length]);
      }
    }
    const [closed] = play([one(WHO.hr, 'q1', { fail: { op: 'PutItem', table: 'help_desk', has: 'OPEN#' } })], desk) as [Played];
    always([closed]);
    expect([brokeDown(closed), firstRead(closed)], 'opening it the plain way').toEqual([true, -1]);
  });

  test('AC-7 What is already so shows the question too, so it records its caller before a word is read; somebody outside HR gets the short answer there as well', async () => {
    once();
    const desk = [...PAY_NAMED, ...q('q1', { handed: 'handed-a', version: 3 }), ...q('q2', { limit: ['hr-a', 'hrtwo-a'], version: 3 }), ...q('q3', { state: 'CLOSED', version: 3 })];
    const cases: [string, Step, string, string][] = [
      ['the same person', assign(WHO.hr, { person_id: 'handed-a' }), 'q1', 'hr-a'], ['the same topic', assign(WHO.hr, { topic_id: 'pay' }), 'q1', 'hr-a'], ['the same limit', limit(WHO.hr, { people: ['hrtwo-a', 'hr-a'] }, {}, 'q2'), 'q2', 'hr-a'], ['no limit, lifted', limit(WHO.hr, { people: null }), 'q1', 'hr-a'],
      ['closed already', close(WHO.hr, {}, {}, 'q3'), 'q3', 'hr-a'], ['closed already, outside HR', close(WHO.named, {}, {}, 'q3'), 'q3', 'named-a'],
    ];
    for (const [what, step, id, person] of cases) {
      const r = only([step], desk);
      expect.soft([changes(r), under(r, 'OPEN#', id).map((x) => x.sk)], `${what}: only the opening is written`).toEqual([[], [`OPEN#${person}#2027-01-11`]]);
      expect.soft(recorded(r) >= 0 && recorded(r) < firstRead(r), `${what}: before a word is read`).toBe(true);
      if (person === 'named-a') expect.soft([bodyOf(r).person, bodyOf(r).opened], `${what}: the short answer`).toEqual([{ name: nameOf('sipho-a'), job_title: 'Job of sipho-a', department: 'Packing' }, undefined]);
    }
  });

  test('AC-7 An answer without the question records nothing: the list, a wrong field, a request used before, a closed question, nobody left, and leaving yourself off', async () => {
    once();
    const desk = [...q('q1', { state: 'CLOSED' }), ...q('q2'), ...q('q3', { limit: ['hr-a'] })];
    const r = run([[list(WHO.hr)], [reply(WHO.hr, { words: '' }), 400], [reply(WHO.hr), 409], [close(WHO.hr, {}, {}, 'q2'), 409], [assign(WHO.hr, { person_id: 'nobody' }, {}, 'q2'), 400], [assign(WHO.hr, { person_id: 'handed-a' }, {}, 'q3'), 409], [limit(WHO.hr, { people: ['sipho-a'] }, {}, 'q2'), 400], [limit(WHO.hr, { people: ['hrtwo-a'] }, {}, 'q2')], [one(WHO.hr, 'nothing'), 404]], desk);
    expect(r.map((x) => (bodyOf(x).error ? bodyOf(x).error : Object.keys(bodyOf(x)).length > 3 ? 'list' : bodyOf(x)))).toEqual(['list', 'INVALID_FIELD', 'QUESTION_CLOSED', 'NO_REPLY_YET', 'INVALID_FIELD', 'NOT_ON_LIMIT', 'INVALID_FIELD', {}, 'Not found']);
    expect((r.at(-1)!.rows ?? []).filter((x) => /#QHR#/.test(x.pk) && x.sk.startsWith('OPEN#')), 'nobody opened anything').toEqual([]);
  });

  // ================================================================================================ AC-8

  const MESSAGE = ['pk', 'sk', 'tenant_id', 'message_id', 'by', 'by_name', 'side', 'kind', 'at', 'words', 'files'];
  const day = (head: Row) => { const { day_pk: _p, day_sk: _s, ...rest } = head as Row & { day_pk?: unknown; day_sk?: unknown }; return rest; };
  const LATE = '2027-01-12T09:30:00.000Z';

  test('AC-8 A reply and a question back change these fields of the question and no other, and add one message; the employee is shown who and when; it leaves the "waiting" tab', async () => {
    once();
    for (const [what, make, kind, words] of [['reply', reply, 'reply', REPLY], ['question back', askBack, 'ask', ASK]] as const) {
      for (const [w, name, person] of [[WHO.hr, nameOf('hr-a'), 'hr-a'], [WHO.named, nameOf('named-a'), 'named-a'], [WHO.paperless, 'Norma Paperless', null], [WHO.nameless, null, null]] as [Caller, string | null, string | null][]) {
        const rows = [...PAY_NAMED, ...q('q1', { more: { planted_later: 'stays' } })];
        const head = headOf(q('q1', { more: { planted_later: 'stays' } }));
        const [r, one_, mineNow, listNow, waiting, theirs] = run([[make(w, { words: `\n ${words}  ` })], [mine.one(WHO.sipho, 'q1')], [mine.list(WHO.sipho)], [list(WHO.hr, { tab: 'employee' })], [list(WHO.hr)], [one(WHO.hr2)]], rows) as [Played, Played, Played, Played, Played, Played];
        const at = `${w.name}, ${what}`;
        expect.soft(saved(r), `${at}: the question`).toEqual({ ...day(head), state: 'EMPLOYEE', hr_last: kind, changed_at: NOW, version: 2, hr_pk: pk(A, 'STATE', 'EMPLOYEE'), hr_sk: `${NOW}#q1`, ...(kind === 'reply' ? { first_reply_at: NOW } : {}) });
        const [asked, message] = under(r, 'MSG#');
        expect.soft([under(r, 'MSG#').length, asked.words], `${at}: one message more`).toEqual([2, 'Words of q1']);
        expect.soft(message, `${at}: the message`).toMatchObject({ sk: `MSG#${NOW}#${message.message_id}`, tenant_id: A, by: person, by_name: name, side: 'hr', kind, at: NOW, words });
        expect.soft(Object.keys(message).filter((k) => !MESSAGE.includes(k)), `${at}: nothing else on a row the employee's function reads`).toEqual([]);
        const [sent] = under(r, 'ONCE#');
        expect.soft([sent.sk, sent.expires_at], `${at}: remembered for a day`).toEqual([`ONCE#hr-${kind === 'reply' ? 'reply-0001' : 'ask-000001'}`, Math.floor(Date.parse(NOW) / 1000) + 86_400]);
        expect.soft(JSON.stringify(sent), `${at}: without the words or the sign-in`).not.toMatch(new RegExp(`${words.slice(0, 11)}|sub-`));
        expect.soft(changes(r).map((c) => c.op), `${at}: all in one transaction`).toEqual(['TransactWriteItems']);
        expect.soft(bodyOf(r), `${at}: the answer is the question as it is now`).toMatchObject({ state: 'EMPLOYEE', hr_last: kind, changed_at: NOW, version: 2, late_days: 0, messages: [{ side: 'asker', name: nameOf('sipho-a'), words: 'Words of q1' }, { id: message.message_id, side: 'hr', kind, name, at: NOW, words }] });
        expect.soft(bodyOf(one_), `${at}: what the employee sees`).toMatchObject({ state: 'EMPLOYEE', hr_last: kind, changed_at: NOW, messages: [{ side: 'asker' }, { side: 'hr', name, at: NOW, words }] });
        expect.soft(bodyOf(mineNow).questions[0], `${at}: in the employee's list`).toMatchObject({ state: 'EMPLOYEE', hr_last: kind, changed_at: NOW });
        expect.soft([ids(listNow), ids(waiting), bodyOf(waiting).counts], `${at}: with the employee now`).toEqual([['q1'], [], { hr: 0, employee: 1 }]);
        expect.soft(said(theirs), `${at}: a colleague reads it`).toEqual(['Words of q1', words]);
      }
    }
  });

  test('AC-8 The first reply\'s moment is set once, by a reply and not by a question back; HR may write again while it is with the employee; "late" and the promised date do not matter to it', async () => {
    once();
    const r = run([[askBack(WHO.hr)], [reply(WHO.hr2, { version: 2 }, { now: LATE })], [reply(WHO.hr, { version: 3, request_id: 'reply-0003' }, { now: '2027-01-13T09:30:00.000Z' })], [mine.one(WHO.sipho, 'q1')], [mine.reply(WHO.sipho, { seen: '{{one:seen}}' }, {}, 'q1')], [reply(WHO.hr, { version: 5, request_id: 'reply-0004' }, { now: '2027-01-14T09:30:00.000Z' })]], q('q1', { reply_by: '2027-01-08' }));
    expect(r.map((x) => saved(x)['first_reply_at'] ?? null)).toEqual([null, LATE, LATE, LATE, LATE, LATE]);
    expect(r.map((x) => saved(x)['state'])).toEqual(['EMPLOYEE', 'EMPLOYEE', 'EMPLOYEE', 'EMPLOYEE', 'WAITING', 'EMPLOYEE']);
    expect([saved(r[2]!)['reply_by'], saved(r[2]!)['waiting_since']], 'the promise is not touched').toEqual(['2027-01-08', OLD]);
    expect(said(r[5]!)).toEqual(['Words of q1', ASK, REPLY, REPLY, 'One more thing.', REPLY]);
  });

  test('AC-8 What is sent is checked: request id, version and words, 1 to 4,000 characters; nothing in the body decides who wrote it, when, or for which company', async () => {
    once();
    const long = 'x'.repeat(4000);
    const bad: [string, Step][] = [];
    const wrong: [string, Record<string, unknown>][] = [['request_id', { request_id: undefined }], ['request_id', { request_id: 'short' }], ['request_id', { request_id: 'has space in it' }], ['request_id', { request_id: 12345678 }], ['words', { words: undefined }], ['words', { words: ' \n ' }], ['words', { words: `${long}y` }], ['words', { words: ['a'] }], ['words', { words: 'bell\u0007' }]];
    const noVersion: [string, Record<string, unknown>][] = [['version', { version: undefined }], ['version', { version: '1' }], ['version', { version: 1.5 }], ['version', { version: null }]];
    for (const [f, b] of [...wrong, ...noVersion]) bad.push([f, reply(WHO.hr, b)], [f, askBack(WHO.hr, b)]);
    for (const [f, b] of wrong) bad.push([f, note(WHO.hr, b)]);
    for (const [f, b] of noVersion) bad.push([f, close(WHO.hr, b)], [f, assign(WHO.hr, { person_id: 'handed-a', ...b })], [f, limit(WHO.hr, { people: ['hr-a'], ...b })]);
    const r = run(bad.map(([, s]) => [s, 400]), q('q1'));
    bad.forEach(([f], i) => expect.soft(bodyOf(r[i]!), `try ${i + 1}`).toEqual({ error: 'INVALID_FIELD', field: f }));
    expect(saved(r.at(-1)!), 'nothing was saved').toEqual(headOf(q('q1')));
    const lies = { by: 'zodwa-a', by_name: 'Somebody Else', by_sub: 'sub-zodwa-a', at: '2020-01-01T00:00:00.000Z', side: 'asker', kind: 'ask', tenant_id: B, person_id: 'zodwa-a', state: 'CLOSED', words: long };
    const [ok, n] = run([[reply(WHO.hr, lies)], [note(WHO.hr, lies)]], q('q1')) as [Played, Played];
    expect(under(ok, 'MSG#')[1]).toMatchObject({ by: 'hr-a', by_name: nameOf('hr-a'), at: NOW, side: 'hr', kind: 'reply', tenant_id: A, words: long });
    expect(notes(n)[0]).toMatchObject({ by: 'hr-a', by_sub: 'sub-hr-a', by_name: nameOf('hr-a'), at: NOW, tenant_id: A });
    for (const body of ['', '{', '[]', '"words"', 'null']) expect.soft(statusOf(only([mine.raw(reply(WHO.hr), body), 400], q('q1'))), `a body that is ${body || 'empty'}`).toBe(400);
  });

  // ================================================================================================ AC-9

  test('AC-9 Two people reply with the same version, one after the other or at the same moment: one message is saved and the second gets a 409 with the first reply in it; pressed again on purpose, it is sent', async () => {
    once();
    const second = { request_id: 'reply-0002', words: 'The second one.' };
    for (const [what, make, theirs] of [['a reply', reply, reply], ['a question back', askBack, reply], ['a reply against a question back', reply, askBack]] as const) {
      const winner = theirs === askBack ? ASK : REPLY;
      const after = run([[theirs(WHO.hr)], [make(WHO.hr2, second), 409], [make(WHO.hr2, { ...second, request_id: 'reply-0003', version: 2 }, { now: LATE })]], q('q1'));
      const atOnce = run([[make(WHO.hr2, second, { cross: theirs(WHO.hr) }), 409]], q('q1'));
      expect.soft(statusOf(atOnce[0]!.crossed!), `${what}: the first is saved`).toBe(200);
      for (const [when, r] of [['after', after[1]!], ['at once', atOnce[0]!]] as const) {
        expect.soft(Object.keys(bodyOf(r)).sort(), `${what}, ${when}`).toEqual(['error', 'question']);
        expect.soft([bodyOf(r).error, bodyOf(r).question?.version, bodyOf(r).question?.state], `${what}, ${when}`).toEqual(['STALE_VERSION', 2, 'EMPLOYEE']);
        expect.soft((bodyOf(r).question?.messages ?? []).map((m: any) => m.words), `${what}, ${when}: the first reply is in it`).toEqual(['Words of q1', winner]);
        expect.soft([under(r, 'MSG#').length, saved(r).version, under(r, 'ONCE#').length], `${what}, ${when}: one message saved, and nothing remembered of the other`).toEqual([2, 2, 1]);
        expect.soft(bodyOf(r).question?.opened?.length, `${what}, ${when}: both are under who opened it`).toBe(2);
      }
      expect.soft(said(after[2]!), `${what}: sent again with the new version`).toEqual(['Words of q1', winner, 'The second one.']);
    }
  });

  test('AC-9 The same against an employee who writes back, a handover, a topic move, a limit, and closing; nothing behind a new version is saved by the server itself', async () => {
    once();
    const desk = [...PAY_NAMED, ...q('q1', { state: 'EMPLOYEE' })];
    const against: [string, Step][] = [['the employee writes back', mine.reply(WHO.sipho, { seen: '{{one:seen}}' }, {}, 'q1')], ['a handover', assign(WHO.hr, { person_id: 'handed-a' })], ['a topic move', assign(WHO.hr, { topic_id: 'leave' })], ['a limit', limit(WHO.hr, { people: ['hr-a', 'hrtwo-a'] })], ['a reply', reply(WHO.hr)]];
    const ours: [string, (more?: Partial<Step>) => Step][] = [
      ['reply', (more) => reply(WHO.hr2, { request_id: 'reply-0002' }, more)], ['ask back', (more) => askBack(WHO.hr2, {}, more)], ['close', (more) => close(WHO.hr2, {}, more)], ['hand over', (more) => assign(WHO.hr2, { person_id: 'hr-a' }, more)], ['topic', (more) => assign(WHO.hr2, { topic_id: 'letters' }, more)], ['limit', (more) => limit(WHO.hr2, { people: ['hrtwo-a'] }, more)],
    ];
    for (const [what, theirs] of against) for (const [name, make] of ours) {
      for (const [when, steps] of [['after', [[mine.one(WHO.sipho, 'q1')], [theirs], [make(), 409]]], ['at once', [[mine.one(WHO.sipho, 'q1')], [make({ cross: theirs }), 409]]]] as [string, [Step, number?][]][]) {
        const r = play(steps.map(([s]) => s), desk);
        always(r);
        const last = r.at(-1)!;
        const alone = when === 'after' ? r[1]! : play([mine.one(WHO.sipho, 'q1'), theirs], desk)[1]!;
        expect.soft([statusOf(last), bodyOf(last)?.error, bodyOf(last)?.question?.version], `${name} against ${what}, ${when}`).toEqual([409, 'STALE_VERSION', 2]);
        expect.soft([saved(last), under(last, 'MSG#').length, events(last).length], `${name} against ${what}, ${when}: only theirs is saved`).toEqual([saved(alone), under(alone, 'MSG#').length, events(alone).length]);
      }
    }
  });

  test('AC-9 If the crossing limit left this person off, or took the handover away, they get the refusal and no word of the question', async () => {
    once();
    const desk = [...PAY_NAMED, ...q('q1', { words: 'Secret platypus', handed: 'handed-a' })];
    const off = (people: string[]) => limit(WHO.hr2, { people });
    for (const [w, theirs, want] of [[WHO.hr, off(['hrtwo-a']), 404], [WHO.named, off(['hrtwo-a']), 404], [WHO.handed, off(['hrtwo-a']), 403], [WHO.handed, assign(WHO.hr2, { person_id: null }), 403], [WHO.named, assign(WHO.hr2, { topic_id: 'leave', person_id: 'zodwa-a' }), 404]] as [Caller, Step, number][]) {
      for (const [name, step] of [['reply', reply(w, {}, { cross: theirs })], ['ask back', askBack(w, {}, { cross: theirs })], ['close', close(w, {}, { cross: theirs })], ...(w === WHO.hr ? [['hand over', assign(w, { person_id: 'zodwa-a' }, { cross: theirs })], ['limit', limit(w, { people: ['hr-a'] }, { cross: theirs })]] as [string, Step][] : [])] as [string, Step][]) {
        const r = play([step], [...desk, ...(name === 'close' ? [headOf(q('q1', { handed: 'handed-a', more: { hr_last: 'reply' } }))] : [])])[0]!;
        always([r]);
        expect.soft([statusOf(r), Object.keys(bodyOf(r))], `${w.name}, ${name}`).toEqual([want, ['error']]);
        expect.soft([JSON.stringify(r.value).includes('platypus'), under(r, 'MSG#').length, under(r, 'OPEN#').some((o) => o.person_id === w.person)], `${w.name}, ${name}: no word, nothing saved, not counted as opened`).toEqual([false, 1, false]);
      }
    }
  });

  test('AC-9 A note that crosses a limit or a handover taken away: its writer gets the refusal and no word of the question', async () => {
    once();
    const desk = [...PAY_NAMED, ...q('q1', { words: 'Secret platypus', handed: 'handed-a' })];
    const off = limit(WHO.hr2, { people: ['hrtwo-a'] });
    for (const [w, theirs, want] of [[WHO.hr, off, 404], [WHO.named, off, 404], [WHO.handed, off, 403], [WHO.handed, assign(WHO.hr2, { person_id: null }), 403]] as [Caller, Step, number][]) {
      const r = play([note(w, {}, { cross: theirs })], desk)[0]!;
      expect.soft(statusOf(r.crossed!), `${w.name}: the other change is saved`).toBe(200);
      expect.soft([statusOf(r), Object.keys(bodyOf(r))], w.name).toEqual([want, ['error']]);
      expect.soft([JSON.stringify(r.value).includes('platypus'), under(r, 'OPEN#').some((o) => o.person_id === w.person)], `${w.name}: no word, not counted as opened`).toEqual([false, false]);
    }
    const gone = play([note(WHO.named, {}, { land: { help_desk: answered({}) } })], [...PAY_NAMED, ...q('q1', { words: 'Secret platypus' })])[0]!;
    expect([statusOf(gone), JSON.stringify(gone.value).includes('platypus')], 'taken off the topic meanwhile').toEqual([403, false]);
  });

  test('AC-9 The same reply, question back or note again, while the question is limited between the two reads: judged again, no word of it', async () => {
    once();
    const limited = headOf(q('q1', { state: 'EMPLOYEE', words: 'Secret platypus', limit: ['hrtwo-a'], version: 3 }));
    for (const [name, make] of [['reply', reply], ['question back', askBack], ['note', note]] as const) {
      const r = play([make(WHO.hr), make(WHO.hr, {}, { after: { has: 'ONCE#hr-', rows: { help_desk: [limited] } } })], q('q1', { words: 'Secret platypus' }));
      expect.soft(statusOf(r[0]!), name).toBe(200);
      expect.soft([statusOf(r[1]!), JSON.stringify(r[1]!.value).includes('platypus')], `${name}, again`).toEqual([404, false]);
    }
  });

  test('AC-9 Two transactions that meet are read again, not thrown; and a write that crosses without a new version loses nothing', async () => {
    once();
    /** One reason for each row of the transaction; closing has one row only. */
    const met = { op: 'TransactWriteItems', once: true, reasons: ['TransactionConflict', 'None', 'None'] };
    const spare = { op: 'TransactWriteItems', once: true, reasons: ['None', 'TransactionConflict', 'None'] };
    const desk = q('q1', { more: { hr_last: 'reply' } });
    for (const fail of [met, spare]) for (const [name, step] of ([['reply', reply(WHO.hr)], ['ask back', askBack(WHO.hr)], ['note', note(WHO.hr)], ['close', close(WHO.hr)], ['hand over', assign(WHO.hr, { person_id: 'handed-a' })], ['limit', limit(WHO.hr, { people: ['hr-a'] })]] as [string, Step][]).filter(([n]) => fail === met || n !== 'close')) {
      const [r, plain] = [only([{ ...step, fail: { ...fail } }], desk), only([step], desk)];
      expect.soft([saved(r), under(r, 'MSG#').length, notes(r).length, events(r).length], `${name}: tried once more, saved once`).toEqual([saved(plain), under(plain, 'MSG#').length, notes(plain).length, events(plain).length]);
    }
    const marked = { ...headOf(q('q1', { more: { hr_last: 'reply' } })), later_field: 'from a later card' };
    for (const step of [reply(WHO.hr), close(WHO.hr), assign(WHO.hr, { person_id: 'handed-a' }), assign(WHO.hr, { topic_id: 'leave' }), limit(WHO.hr, { people: ['hr-a'] })]) expect.soft(saved(only([{ ...step, land: { help_desk: [marked] } }], desk))['later_field'], 'the row is not put back whole').toBe('from a later card');
  });

  // ================================================================================================ AC-10

  test('AC-10 The same request twice, or twice at the same moment, is one reply, one question back and one note; with other words, from somebody else or for another call it is refused', async () => {
    once();
    for (const [name, make, count] of [['reply', reply, (r: Played) => under(r, 'MSG#').length - 1], ['question back', askBack, (r: Played) => under(r, 'MSG#').length - 1], ['note', note, (r: Played) => notes(r).length]] as const) {
      const id = { request_id: 'the-same-1' };
      const desk = [...PAY_NAMED, ...q('q1')];
      const twice = run([[make(WHO.hr, id)], [make(WHO.hr, id)], [make(WHO.hr, { ...id, words: 'Other words.' }), 409], [make(WHO.hr2, id), 409], [make(WHO.named, id), 409]], desk);
      expect.soft([count(twice[1]!), changes(twice[1]!)], `${name}, twice: saved once, the repeat changes nothing`).toEqual([1, []]);
      expect.soft(bodyOf(twice[1]!), `${name}, twice: the same answer`).toEqual(bodyOf(twice[0]!));
      expect.soft(twice.slice(2).map((r) => bodyOf(r)), `${name}: other words, a colleague, somebody named`).toEqual([{ error: 'REQUEST_USED' }, { error: 'REQUEST_USED' }, { error: 'REQUEST_USED' }]);
      expect.soft(count(twice[4]!), `${name}: still one`).toBe(1);
      const atOnce = run([[make(WHO.hr, id, { cross: make(WHO.hr, id) })]], desk)[0]!;
      expect.soft([statusOf(atOnce.crossed!), count(atOnce), bodyOf(atOnce)], `${name}, at the same moment: both are told, one is saved`).toEqual([200, 1, bodyOf(atOnce.crossed!)]);
      const others = ([['reply', reply], ['question back', askBack], ['note', note]] as const).filter(([n]) => n !== name);
      const r = run([[make(WHO.hr, { ...id, words: 'Same words' })], ...others.map(([, o]) => [o(WHO.hr, { ...id, words: 'Same words', version: 2 }), 409] as [Step, number])], desk);
      expect.soft(r.slice(1).map((x) => bodyOf(x)), `${name}: its number in another call`).toEqual([{ error: 'REQUEST_USED' }, { error: 'REQUEST_USED' }]);
    }
    const later = run([[reply(WHO.hr)], [close(WHO.hr2, { version: 2 })], [reply(WHO.hr)], [limit(WHO.hr2, { version: 3, people: ['hrtwo-a'] })], [reply(WHO.hr), 404]], q('q1'));
    expect([bodyOf(later[2]!).state, said(later[2]!).length], 'the same request after a colleague closed it: the question as it is now').toEqual(['CLOSED', 2]);
  });

  // ================================================================================================ AC-11

  const opens = (w: Caller, id = 'q1') => one(w, id, { quiet: true });
  test('AC-11 Hand over to HR, to somebody named and to somebody with neither: they can open that one and no other; taken back, not any more; the version goes up and no date moves', async () => {
    once();
    const desk = [...answered({ leave: [by.name('named-a')] }), ...q('q1', { reply_by: '2027-01-12' }), ...q('q2')];
    for (const [w, before, back] of [[WHO.hr2, 200, 200], [WHO.named, 404, 404], [WHO.handed, 403, 403], [WHO.manager, 403, 403]] as [Caller, number, number][]) {
      const r = run([[opens(w), before], [assign(WHO.hr, { person_id: w.person }, { now: LATE })], [opens(w)], [opens(w, 'q2'), before], [assign(WHO.hr, { version: 2, person_id: null })], [opens(w), back]], desk);
      const head = headOf(q('q1', { reply_by: '2027-01-12' }));
      expect.soft(saved(r[1]!), `${w.name}: only who has it, and the version`).toEqual({ ...head, handed_to: w.person, version: 2 });
      expect.soft(bodyOf(r[1]!), `${w.name}: the answer`).toMatchObject({ version: 2, changed_at: OLD, answered_by: { kind: 'person', name: nameOf(w.person!) } });
      expect.soft([saved(r[4]!).handed_to ?? null, saved(r[4]!).version, saved(r[4]!).changed_at], `${w.name}: taken back`).toEqual([null, 3, OLD]);
      expect.soft(bodyOf(r[4]!).answered_by.kind, `${w.name}: everyone in HR again`).toBe('hr');
    }
  });

  test('AC-11 Who may be handed a question: a person of this company who still works here, can sign in and did not ask it; a limited question only within its limit; every refusal writes nothing', async () => {
    once();
    const who = (person_id: unknown) => assign(WHO.hr, { person_id });
    const wrong: [string, unknown, string][] = [['no such person', 'ghost-a', 'UNKNOWN_PERSON'], ['company B\'s person', 'zodwa-b', 'UNKNOWN_PERSON'], ['somebody who left', 'left-a', 'UNKNOWN_PERSON'], ['withdrawn', 'withdrawn-a', 'UNKNOWN_PERSON'], ['no sign-in', 'nosignin-a', 'NO_SIGN_IN'], ['the one who asks', 'sipho-a', 'IS_ASKER']];
    const r = run([...wrong.map(([, id]) => [who(id), 400] as [Step, number]), ...['', 'a b', 'x'.repeat(65), 7, ['hr-a'], { id: 'hr-a' }, 'zodwa-a#PROFILE'].map((id) => [who(id), 400] as [Step, number])], q('q1'), [mine.human(A, 'withdrawn-a', { status: 'WITHDRAWN' })]);
    wrong.forEach(([what, , code], i) => expect.soft(bodyOf(r[i]!), what).toEqual({ error: 'INVALID_FIELD', field: 'person_id', code }));
    r.slice(wrong.length).forEach((x, i) => { expect.soft([bodyOf(x).error, bodyOf(x).field], `oddly spelled, ${i + 1}`).toEqual(['INVALID_FIELD', 'person_id']); expect.soft(x.calls.filter((c) => c.op === 'Query' && /core-people/.test(JSON.stringify(c.input)) && !/hr-a|sub-hr/.test(JSON.stringify(c.input))), `oddly spelled, ${i + 1}: checked before anybody is read`).toEqual([]); });
    expect(bodyOf(only([assign(WHO.hr), 400], q('q1'))).error, 'neither a person nor a topic').toBe('INVALID_FIELD');
    const limited = run([[assign(WHO.hr, { person_id: 'handed-a' }), 409], [assign(WHO.hr, { person_id: 'zodwa-a' })], [opens(WHO.zodwa)]], q('q1', { limit: ['hr-a', 'zodwa-a'] }));
    expect(bodyOf(limited[0]!), 'not on the limit').toEqual({ error: 'NOT_ON_LIMIT' });
    const closed = run([[assign(WHO.hr, { person_id: 'handed-a' })]], q('q1', { state: 'CLOSED' }))[0]!;
    expect([saved(closed).handed_to, saved(closed).state], 'a closed one can be handed over too').toEqual(['handed-a', 'CLOSED']);
    for (const w of [WHO.named, WHO.handed]) expect.soft(statusOf(only([assign(w, { person_id: 'zodwa-a' }), 403], [...PAY_NAMED, ...q('q1', { handed: 'handed-a' })])), `${w.name} may not`).toBe(403);
  });

  test('AC-11 The answer says whether that person has a list of questions; what is already so is answered with nothing written, also with an old version', async () => {
    once();
    const today = [{ away_id: 'away-a', person_id: 'standin-a', from: '2027-01-01', to: '2027-01-31', since: '2026-12-01T08:00:00.000Z' }];
    const desk = [...answered({ leave: [by.name('named-a'), by.name('away-a')], letters: [by.group('g1')] }), ...crew({ g1: [['member-a']] }), ...standIns(today), ...q('q1')];
    const shut = mine.active(A, 'OPEN', { open: false });
    const lists: [Caller, boolean, boolean][] = [[WHO.hr2, true, true], [WHO.named, true, false], [WHO.member, true, false], [WHO.standin, true, false], [WHO.handed, false, false], [WHO.exhr, false, false]];
    for (const [w, open, closed] of lists) {
      expect.soft(bodyOf(only([assign(WHO.hr, { person_id: w.person })], desk)).has_list, `${w.name}, open to staff`).toBe(open);
      expect.soft(bodyOf(only([assign(WHO.hr, { person_id: w.person })], [...desk, ...shut])).has_list, `${w.name}, while it is closed`).toBe(closed);
    }
    const lookup = { op: 'ListUsersInGroup' };
    const [broken] = play([assign(WHO.hr, { person_id: 'handed-a' }, { fail: lookup })], desk) as [Played];
    always([broken]);
    expect([brokeDown(broken), changes(broken)], 'looked up before it is saved').toEqual([true, []]);
    const same = run([[assign(WHO.hr, { person_id: 'handed-a', version: 1 })], [assign(WHO.hr, { person_id: null, version: 1 }, {}, 'q2')], [assign(WHO.hr, { person_id: 'handed-a', topic_id: 'pay', version: 2 })]], [...q('q1', { handed: 'handed-a', version: 5 }), ...q('q2', { version: 5 })]);
    for (const [i, x] of same.entries()) expect.soft([changes(x), bodyOf(x).version], `already so, ${i + 1}`).toEqual([[], 5]);
    expect(bodyOf(same[0]!).has_list, 'still told').toBe(false);
  });

  test('AC-11, AC-12, AC-13 An employee who writes back with what they were shown before a handover, a topic move or a limit is stopped, also at the same moment', async () => {
    once();
    const desk = [...answered({ pay: [by.name('named-a')], leave: [by.name('member-a')] }), ...q('q1')];
    for (const [what, step] of [['handover', assign(WHO.hr, { person_id: 'handed-a' })], ['topic', assign(WHO.hr, { topic_id: 'leave' })], ['limit', limit(WHO.hr, { people: ['hr-a'] })]] as [string, Step][]) {
      const back = (more: Partial<Step> = {}) => mine.reply(WHO.sipho, { seen: '{{one:seen}}' }, more, 'q1');
      for (const r of [run([[mine.one(WHO.sipho, 'q1')], [step], [back(), 409]], desk), run([[mine.one(WHO.sipho, 'q1')], [back({ cross: step }), 409]], desk)]) {
        expect.soft([bodyOf(r.at(-1)!), under(r.at(-1)!, 'MSG#').length], what).toEqual([{ error: 'FORM_CHANGED' }, 1]);
      }
    }
  });

  // ================================================================================================ AC-12

  test('AC-12 Moved to another topic: its answerer can open it if named before the move, the old one cannot; the handover is emptied; what the employee chose, was asked and was promised stays', async () => {
    once();
    const move = '2027-01-11T07:14:00.000Z';
    const extra = [{ id: 'who', label: 'Who is the letter for?', kind: 'text', value: 'My bank' }];
    const rows = q('q1', { topic: LETTERS, handed: 'handed-a' }).map((x) => (x.sk.startsWith('MSG#') ? { ...x, extra } : x));
    const desk = [...answered({ letters: [by.name('named-a')], pay: [by.name('member-a', '2027-01-10T08:00:00.000Z'), by.name('second-a', '2027-01-11T07:14:00.001Z')] }), ...rows];
    const r = run([[opens(WHO.named)], [opens(WHO.member), 404], [assign(WHO.hr, { topic_id: 'pay' })], [opens(WHO.member)], [opens(WHO.second), 404], [opens(WHO.named), 404], [opens(WHO.handed), 403], [mine.one(WHO.sipho, 'q1')], [mine.list(WHO.sipho)], [list(WHO.hr)], [list(WHO.hr, { topic: 'letters' })]], desk);
    expect(saved(r[2]!)).toEqual({ ...headOf(rows), topic_id: 'pay', topic_since: move, handed_to: null, version: 2 });
    expect(bodyOf(r[2]!), 'HR sees the topic it is under now').toMatchObject({ topic: { id: 'pay', name: 'Topic pay' }, extra, changed_at: OLD, reply_by: '2027-01-12', version: 2 });
    expect([bodyOf(r[7]!).topic, bodyOf(r[7]!).extra, bodyOf(r[7]!).reply_by, bodyOf(r[8]!).questions[0].topic], 'the employee sees the one they chose').toEqual(['Topic letters', extra, '2027-01-12', 'Topic letters']);
    expect([bodyOf(r[9]!).questions[0].topic, ids(r[10]!)]).toEqual([{ id: 'pay', name: 'Topic pay' }, []]);
    const both = only([assign(WHO.hr, { topic_id: 'pay', person_id: 'zodwa-a' })], desk);
    expect([saved(both).topic_id, saved(both).handed_to, saved(both).version], 'both at once').toEqual(['pay', 'zodwa-a', 2]);
    const none = run([[assign(WHO.hr, { topic_id: 'pay' })], [one(WHO.hr)]], q('q1', { topic: null }));
    expect([saved(none[0]!).topic_id, saved(none[0]!).topic, bodyOf(none[1]!).topic], 'one asked without a topic').toEqual(['pay', null, { id: 'pay', name: 'Topic pay' }]);
  });

  test('AC-12 The topic\'s name: the one the employee chose while it is still under it, today\'s name after a move', async () => {
    once();
    const renamed = topics([topic('pay', { name: 'Wages' }), topic('letters', { name: 'Papers' })]);
    const r = run([[one(WHO.hr)], [list(WHO.hr)], [assign(WHO.hr, { topic_id: 'letters' })], [list(WHO.hr)], [assign(WHO.hr, { topic_id: 'pay', version: 2 })]], [...renamed, ...q('q1')]);
    expect([bodyOf(r[0]!).topic.name, bodyOf(r[1]!).questions[0].topic.name, bodyOf(r[2]!).topic.name, bodyOf(r[3]!).questions[0].topic.name, bodyOf(r[4]!).topic.name]).toEqual(['Topic pay', 'Topic pay', 'Papers', 'Papers', 'Topic pay']);
  });

  test('AC-12 The topic it is already under changes nothing and is never an error, also when it is hidden now; private, hidden, unknown and empty ones are refused', async () => {
    once();
    const all = topics([topic('pay', { shown: false, answerers: [by.name('named-a', '2027-01-09T08:00:00.000Z')] }), topic('leave'), topic('hours', { shown: false }), topic('private')]);
    const desk = [...all, ...q('q1', { handed: 'handed-a' })];
    const r = run([[assign(WHO.hr, { topic_id: 'pay', version: 7 })], [opens(WHO.named), 404], [assign(WHO.hr, { topic_id: 'pay', person_id: 'zodwa-a' })], ...['private', 'hours', 'nothing', '', 5, null].map((topic_id) => [assign(WHO.hr, { topic_id, version: 2 }), 400] as [Step, number])], desk);
    expect([changes(r[0]!), saved(r[0]!)], 'the same one: nothing written, not its moment, nor who has it').toEqual([[], headOf(q('q1', { handed: 'handed-a' }))]);
    expect([saved(r[2]!).topic_since, saved(r[2]!).handed_to, saved(r[2]!).version], 'the same one sent along with a person').toEqual([OLD, 'zodwa-a', 2]);
    for (const x of r.slice(3)) expect.soft(bodyOf(x)).toMatchObject({ error: 'INVALID_FIELD', field: 'topic_id' });
    const limited = [...answered({ pay: [by.name('named-a')] }), ...q('q1', { limit: ['named-a'] })];
    expect(statusOf(only([assign(WHO.hr, { topic_id: 'leave' }), 404], limited)), 'HR who is not on the limit').toBe(404);
  });

  test('AC-12, AC-11 A limited question keeps somebody who can read it: a topic move or a handover taken back that leaves nobody is refused', async () => {
    once();
    // hrthree is on the limit and in HR's group when they act, and out of the sign-in list by then: nobody could read it afterwards but the one named.
    const desk = [...answered({ pay: [by.name('named-a')] }), ...q('q1', { limit: ['ex-a', 'named-a'] }), ...q('q2', { limit: ['ex-a', 'handed-a'], handed: 'handed-a' })];
    const ex: Row = mine.human(A, 'ex-a', { user_sub: 'sub-ex-a' });
    const EX: Caller = { ...WHO.hr3, name: 'ex', sub: 'sub-ex-a', person: 'ex-a' };
    const r = run([[assign(EX, { topic_id: 'leave' }), 409], [assign(EX, { person_id: null }, {}, 'q2'), 409], [assign(EX, { person_id: 'named-a' }, {}, 'q1')]], desk, [ex]);
    expect([bodyOf(r[0]!), bodyOf(r[1]!)]).toEqual([{ error: 'NOBODY_LEFT' }, { error: 'NOBODY_LEFT' }]);
    expect(saved(r[2]!).handed_to).toBe('named-a');
  });

  // ================================================================================================ AC-13

  test('AC-13 Limit to two, to one, to somebody named, change it and lift it: from then on only they can open it; the employee is told who; a handover to somebody left off is emptied; no date moves', async () => {
    once();
    const desk = [...PAY_NAMED, ...q('q1', { handed: 'handed-a' })];
    const told = (r: Played) => bodyOf(r).readers;
    const r = run([
      [limit(WHO.hr, { people: ['hr-a', 'hrtwo-a'] }, { now: LATE })], [mine.one(WHO.sipho, 'q1')], [opens(WHO.hr3), 404], [opens(WHO.hr2)], [opens(WHO.named), 404], [opens(WHO.handed), 403],
      [limit(WHO.hr2, { people: ['named-a', 'hrtwo-a'], version: 2 })], [opens(WHO.named)], [opens(WHO.hr), 404], [mine.one(WHO.sipho, 'q1')],
      [limit(WHO.hr2, { people: null, version: 3 })], [opens(WHO.hr3)], [mine.one(WHO.sipho, 'q1')],
    ], desk);
    const head = headOf(q('q1', { handed: 'handed-a' }));
    expect({ ...saved(r[0]!), limit: sorted(saved(r[0]!).limit) }, 'only the limit, the handover and the version').toEqual({ ...head, limit: ['hr-a', 'hrtwo-a'], handed_to: null, version: 2 });
    expect([bodyOf(r[0]!).limited, bodyOf(r[0]!).changed_at], 'the answer').toEqual([true, OLD]);
    expect([told(r[1]!).hr, sorted(told(r[1]!).names)]).toEqual([false, sorted([nameOf('hr-a'), nameOf('hrtwo-a')])]);
    expect([told(r[9]!).hr, sorted(told(r[9]!).names)]).toEqual([false, sorted([nameOf('hrtwo-a'), nameOf('named-a')])]);
    expect([saved(r[10]!).limit ?? null, saved(r[10]!).version, bodyOf(r[10]!).limited, told(r[12]!)], 'lifted').toEqual([null, 4, false, { hr: true, names: [nameOf('named-a')] }]);
    const kept = run([[limit(WHO.hr, { people: ['hr-a', 'handed-a'] })], [opens(WHO.handed)]], desk);
    expect(saved(kept[0]!).handed_to, 'a handover to somebody on it stays').toBe('handed-a');
    const older = only([limit(WHO.hr, { people: ['hr-a'] })], [...desk, openedRow('q1', 'hrthree', '2027-01-10')]);
    expect(bodyOf(older).opened.map((o: any) => o.name), 'who opened it before stays listed').toEqual([nameOf('hr-a'), nameOf('hrthree-a')]);
    for (const w of [WHO.named, WHO.handed]) expect.soft(statusOf(only([limit(w, { people: ['hr-a'] }), 403], desk)), `${w.name} may not`).toBe(403);
  });

  test('AC-13 Leaving yourself off answers {} with nothing of the question, and it is gone for you; HR without a record can only do that; the same people again writes nothing', async () => {
    once();
    const desk = q('q1', { words: 'Secret platypus' });
    for (const w of [WHO.hr, WHO.paperless]) {
      const r = run([[limit(w, { people: ['hrtwo-a'] })], [one(w), 404], [one(WHO.hr2)]], desk);
      expect.soft([bodyOf(r[0]!), saved(r[0]!).limit, under(r[1]!, 'OPEN#')], w.name).toEqual([{}, ['hrtwo-a'], []]);
      expect.soft(said(r[2]!), `${w.name}: the other can`).toEqual(['Secret platypus']);
    }
    const same = run([[limit(WHO.hr, { people: ['hrtwo-a', 'hr-a'], version: 1 })], [limit(WHO.hr, { people: null, version: 1 }, {}, 'q2')]], [...q('q1', { limit: ['hr-a', 'hrtwo-a'], version: 3 }), ...q('q2', { version: 3 })]);
    for (const x of same) expect.soft([changes(x), bodyOf(x).version], 'already so').toEqual([[], 3]);
  });

  test('AC-13 Everybody on a limit must be able to read it then: a leaver, no sign-in, the asker, company B\'s person, somebody no longer in HR and somebody with no right are all CANNOT_READ; 1 to 20 people', async () => {
    once();
    const desk = [...answered({ pay: [by.name('named-a'), by.name('left-a'), by.name('second-a', '2027-01-09T08:00:00.000Z')] }), ...q('q1')];
    const no: [string, unknown[]][] = [['left', ['left-a']], ['no sign-in', ['nosignin-a']], ['the asker', ['sipho-a']], ['company B', ['hr-b']], ['nobody', ['ghost-a']], ['not in HR any more', ['exhr-a']], ['no right', ['zodwa-a']], ['named after the question', ['second-a']], ['one good, one not', ['hr-a', 'zodwa-a']], ['one good, one who left', ['hr-a', 'left-a']], ['one good, one with no sign-in', ['hr-a', 'nosignin-a']], ['one good, the asker', ['hr-a', 'sipho-a']], ['one good, one of company B', ['hr-a', 'hr-b']]];
    const r = run(no.map(([, people]) => [limit(WHO.hr, { people }), 400] as [Step, number]), desk);
    no.forEach(([what], i) => expect.soft(bodyOf(r[i]!), what).toEqual({ error: 'INVALID_FIELD', field: 'people', code: 'CANNOT_READ' }));
    expect(bodyOf(only([limit(WHO.hr2, { people: ['hr-a', 'hrtwo-a'] }), 400], q('q1', { asker: 'hr-a' }))).code, 'the asker is in HR').toBe('CANNOT_READ');
    const folk = Array.from({ length: 21 }, (_x, i) => mine.human(A, `crew${i}-a`));
    const big = [...answered({ pay: [by.group('g1'), by.group('g2')] }), ...crew({ g1: folk.slice(0, 20).map((p) => [String(p['person_id'])]), g2: folk.slice(20).map((p) => [String(p['person_id'])]) }), ...q('q1')];
    const crewIds = folk.map((p) => String(p['person_id']));
    const shape = run([[limit(WHO.hr, { people: crewIds }), 400], [limit(WHO.hr, { people: [] }), 400], [limit(WHO.hr, { people: undefined }), 400], [limit(WHO.hr, { people: 'hr-a' }), 400], [limit(WHO.hr, { people: ['hr a'] }), 400], [limit(WHO.hr, { people: [null] }), 400], [limit(WHO.hr, { people: crewIds.slice(0, 20) })]], big, folk);
    for (const x of shape.slice(0, 6)) expect.soft(bodyOf(x)).toMatchObject({ error: 'INVALID_FIELD', field: 'people' });
    expect(saved(shape[6]!).limit).toHaveLength(20);
  });

  test('AC-13 Whom to choose from: everybody who could read it if they were on the limit, by name, with their job; never the asker, somebody who left, company B\'s HR or HR without a record', async () => {
    once();
    const desk = [...answered({ pay: [by.name('named-a'), by.group('g1')] }), ...crew({ g1: [['member-a'], ['left-a'], ['second-a', '2027-01-09T08:00:00.000Z'], ['sipho-a']] }), ...q('q1', { handed: 'handed-a' }), ...q('q2', { asker: 'hr-a', topic: null }), ...q('q3', { limit: ['hr-a'] })];
    const r = run([[withReaders(WHO.hr)], [withReaders(WHO.hr2, 'q2')], [withReaders(WHO.hr, 'q3')], [one(WHO.hr)]], desk);
    const people = (...list: string[]) => list.map((id) => ({ person_id: id, name: nameOf(id), job_title: `Job of ${id}` })).sort((a, b) => (a.name < b.name ? -1 : 1));
    const HR = ['hr-a', 'hradmin-a', 'hrtwo-a', 'hrthree-a'];
    /** Yes or no marks beside a person (is it the caller, is it on the limit now) are the builder's choice; anything else is not (T-466). */
    const choice = (x: Played) => bodyOf(x).choose?.map((c: any) => Object.fromEntries(Object.entries(c).filter(([, v]) => typeof v !== 'boolean')));
    expect(choice(r[0]!)).toEqual(people(...HR, 'named-a', 'member-a', 'handed-a'));
    expect(choice(r[1]!), 'the asker is in HR; no topic').toEqual(people(...HR.slice(1)));
    expect(choice(r[2]!), 'already limited: also those who are off it now').toEqual(people(...HR, 'named-a', 'member-a'));
    expect(bodyOf(r[3]!).choose, 'only when asked for').toBeUndefined();
    const all = run([[limit(WHO.hr, { people: bodyOf(r[0]!).choose.map((c: any) => c.person_id) })]], desk);
    expect(saved(all[0]!).limit, 'and every one of them may be chosen').toHaveLength(7);
    for (const x of r) expect(x.calls.filter((c) => c.op === 'ListUsersInGroup').length, 'the sign-in list is read once, page by page').toBeLessThanOrEqual(2);
  });

  // ================================================================================================ AC-14

  test('AC-14 A question nobody on its limit can read any more: an Administrator gives it to people in HR and learns nothing; HR who is an Administrator and not on it the same way', async () => {
    once();
    const stuck = q('q1', { limit: ['left-a', 'exhr-a'], words: 'Secret platypus', handed: 'left-a' });
    for (const w of [WHO.admin, WHO.hrAdmin]) {
      const free = (body: Record<string, unknown>) => limit(w, { version: undefined, ...body });
      const no = run([null, [], ['zodwa-a'], ['admin-a'], ['named-a'], ['hr-b'], ['sipho-a'], ['ghost-a'], ['left-a'], ['hr-a', 'zodwa-a'], 'hr-a', undefined].map((people) => [free({ people }), 400] as [Step, number]), [...PAY_NAMED, ...stuck]);
      for (const x of no) expect.soft(bodyOf(x), `${w.name}: no reason beyond the field`).toEqual({ error: 'INVALID_FIELD', field: 'people' });
      const r = run([[one(w), w === WHO.admin ? 403 : 404], [free({ people: ['hr-a', 'hrtwo-a'], version: 99 })], [one(WHO.hr)], [free({ people: ['hrthree-a'] }), 404]], [...PAY_NAMED, ...stuck], [], ['platypus']);
      expect.soft(answer(r[1]!), `${w.name}: freed`).toEqual([200, {}]);
      expect.soft([sorted(saved(r[1]!).limit), saved(r[1]!).handed_to ?? null, saved(r[1]!).version, saved(r[1]!).changed_at], `${w.name}: the row`).toEqual([['hr-a', 'hrtwo-a'], null, 2, OLD]);
      expect.soft(under(r[1]!, 'OPEN#'), `${w.name}: that is not opening it`).toEqual([]);
      expect.soft(said(r[2]!), `${w.name}: HR can read it now`).toEqual(['Secret platypus']);
      const raced = run([[{ ...free({ people: ['hrthree-a'] }), land: { help_desk: [headOf(q('q1', { limit: ['hr-a'], version: 2 }))] } }, 404]], [...PAY_NAMED, ...stuck])[0]!;
      expect.soft([saved(raced).limit, saved(raced).version, events(raced)], `${w.name}: no longer stuck by the time it is written`).toEqual([['hr-a'], 2, []]);
      const stillStuck = run([[{ ...free({ people: ['hrthree-a'] }), land: { help_desk: [headOf(q('q1', { limit: ['left-a'], version: 2 }))] } }]], [...PAY_NAMED, ...stuck])[0]!;
      expect.soft([saved(stillStuck).limit, saved(stillStuck).version], `${w.name}: still stuck after somebody's change`).toEqual([['hrthree-a'], 3]);
      const others = play([assign(w, { person_id: 'hr-a' }), reply(w), close(w), note(w), askBack(w)], stuck);
      always(others, ['platypus']);
      for (const x of others) expect.soft([[403, 404].includes(statusOf(x) as number), writes(x)], `${w.name}: nothing else opens`).toEqual([true, []]);
    }
    const self = run([[limit(WHO.hrAdmin, { version: undefined, people: ['hradmin-a'] })]], stuck)[0]!;
    expect([bodyOf(self), under(self, 'OPEN#')], 'given to themselves: still nothing of it in the answer').toEqual([{}, []]);
    const own = play([limit(WHO.hrAdmin, { people: ['hr-a'] })], q('q1', { asker: 'hradmin-a', limit: ['left-a'] }));
    expect([statusOf(own[0]!), writes(own[0]!)], 'not their own question').toEqual([404, []]);
  });

  // ================================================================================================ AC-15

  test('AC-15 Close: after a reply or a question back, not before either; once is enough; an old version is stopped; the employee can open it again, with a new date', async () => {
    once();
    for (const hr_last of ['reply', 'ask']) {
      const rows = q('q1', { state: 'EMPLOYEE', version: 3, more: { hr_last, day_pk: 'DAY#2027-01-12', day_sk: `${A}#q1` } });
      const r = run([[close(WHO.hr, { version: 3 })], [close(WHO.hr2, { version: 3 })], [list(WHO.hr, { tab: 'closed' })], [mine.one(WHO.sipho, 'q1')], [mine.reply(WHO.sipho, { seen: '{{one:seen}}' }, { now: LATE }, 'q1')], [list(WHO.hr)], [close(WHO.hr, { version: 5 })]], rows);
      expect.soft(saved(r[0]!), `after a ${hr_last}`).toEqual({ ...day(headOf(rows)), state: 'CLOSED', closed_at: NOW, closed_by: 'hr', changed_at: NOW, version: 4, hr_pk: pk(A, 'STATE', 'CLOSED'), hr_sk: `${NOW}#q1` });
      expect.soft([bodyOf(r[0]!).state, bodyOf(r[0]!).closed_by, changes(r[1]!), bodyOf(r[1]!).version, ids(r[2]!)]).toEqual(['CLOSED', 'hr', [], 4, ['q1']]);
      expect.soft([bodyOf(r[3]!).state, bodyOf(r[3]!).closed_by], 'the employee sees it').toEqual(['CLOSED', 'hr']);
      expect.soft([saved(r[4]!).state, saved(r[4]!).reply_by, bodyOf(r[5]!).questions[0].reply_by], 'back with HR, with a new date').toEqual(['WAITING', '2027-01-14', '2027-01-14']);
      expect.soft(saved(r[6]!).state, 'closed again without a new reply').toBe('CLOSED');
    }
    const never = run([[close(WHO.hr), 409], [note(WHO.hr)], [close(WHO.hr), 409], [close(WHO.hr, {}, {}, 'q2')]], [...q('q1'), ...q('q2', { state: 'CLOSED', version: 6 })]);
    expect([bodyOf(never[0]!), bodyOf(never[2]!), changes(never[3]!)], 'never a word from HR; and closed by the employee already').toEqual([{ error: 'NO_REPLY_YET' }, { error: 'NO_REPLY_YET' }, []]);
    const shut = run([[reply(WHO.hr), 409], [askBack(WHO.hr), 409], [note(WHO.hr)]], q('q1', { state: 'CLOSED' }));
    expect([bodyOf(shut[0]!), bodyOf(shut[1]!), notes(shut[2]!).length], 'a closed one takes a note, not a reply').toEqual([{ error: 'QUESTION_CLOSED' }, { error: 'QUESTION_CLOSED' }, 1]);
  });

  // ================================================================================================ AC-16

  test('AC-16 A handover, a topic move, a limit, a lifted limit and an Administrator freeing one are each kept once, with who, when, before and after; no answer shows them', async () => {
    once();
    const cases: [string, Step, Q, string[], string[]][] = [
      ['handed', assign(WHO.hr, { person_id: 'zodwa-a' }), { handed: 'handed-a' }, ['handed-a'], ['zodwa-a']], ['handed', assign(WHO.hr, { person_id: null }), { handed: 'handed-a' }, ['handed-a'], []], ['topic', assign(WHO.hr, { topic_id: 'leave' }), {}, ['pay'], ['leave']],
      ['limited', limit(WHO.hr, { people: ['hr-a', 'hrtwo-a'] }), {}, [], ['hr-a', 'hrtwo-a']], ['limited', limit(WHO.hr, { people: ['hr-a'] }), { limit: ['hr-a', 'hrtwo-a'] }, ['hr-a', 'hrtwo-a'], ['hr-a']], ['unlimited', limit(WHO.hr, { people: null }), { limit: ['hr-a', 'hrtwo-a'] }, ['hr-a', 'hrtwo-a'], []],
      ['freed', limit(WHO.admin, { people: ['hrtwo-a'] }), { limit: ['left-a'] }, ['left-a'], ['hrtwo-a']],
    ];
    for (const [event, step, before, was, is] of cases) {
      const w = event === 'freed' ? WHO.admin : WHO.hr;
      const r = only([step], q('q1', before));
      const rows = events(r).filter((x) => x.event === event);
      expect.soft(rows.length, `${event}: once`).toBe(1);
      const { pk: at, sk, tenant_id, note_id, event: _e, by: who, by_sub, by_name, at: when, words, ...rest } = rows[0] ?? {};
      expect.soft([at, sk, tenant_id, who, by_sub, by_name, when, words ?? null], `${event}: who and when`).toEqual([pk(A, 'QHR', 'q1'), `NOTE#${NOW}#${note_id}`, A, w.person, w.sub, nameOf(w.person!), NOW, null]);
      for (const id of [...was, ...is]) expect.soft(JSON.stringify(rest), `${event}: before and after`).toContain(`"${id}"`);
      expect.soft(changes(r).map((c) => c.op), `${event}: with the change itself`).toEqual(['TransactWriteItems']);
    }
    const r = run([[assign(WHO.hr, { person_id: 'handed-a' })], [assign(WHO.hr, { topic_id: 'leave', version: 2 })], [limit(WHO.hr, { people: ['hr-a'], version: 3 })], [limit(WHO.hr, { people: null, version: 4 })], [one(WHO.hr)], [mine.one(WHO.sipho, 'q1')], [list(WHO.hr)], [limit(WHO.hr, { people: null, version: 5 })], [assign(WHO.hr, { topic_id: 'leave', person_id: null, version: 5 })]], q('q1'));
    expect([bodyOf(r[4]!).notes, bodyOf(r[4]!).messages.length, bodyOf(r[5]!).messages.length], 'shown nowhere').toEqual([[], 1, 1]);
    expect(events(r[8]!).filter((x) => x.event !== 'handed').map((x) => x.event).sort(), 'nothing for what was already so').toEqual(['limited', 'topic', 'unlimited']);
  });

  // ================================================================================================ AC-17

  test('AC-17 Company B, straight after A on a warm function with the same ids of person, topic, group and question: its list, counts, choices, facts, names and notes are only its own', async () => {
    once();
    const TWIN = (t: string) => mine.human(t, 'twin', { last_name: t === A ? 'OnlyA' : 'OnlyB', user_sub: `sub-twin-${t === A ? 'a' : 'b'}`, job_title: t === A ? 'JobA' : 'JobB', manager_name: t === A ? 'BossOnlyA' : 'BossOnlyB' });
    const ASKER = (t: string) => mine.human(t, 'asker', { last_name: t === A ? 'AskerOnlyA' : 'AskerOnlyB', user_sub: `sub-asker-${t === A ? 'a' : 'b'}`, manager_name: t === A ? 'BossOnlyA' : 'BossOnlyB' });
    const desk = (t: string, mark: string): Row[] => [
      ...topics([topic('pay', { name: `Pay ${mark}`, answerers: [by.name('twin')] }), topic('letters', { name: `Letters ${mark}`, answerers: [by.group('g1')] })], t), ...mine.groups({ g1: { name: `Crew ${mark}`, members: [{ person_id: 'twin', since: mine.LONG_AGO }] } }, t),
      ...q('q1', { tenant: t, asker: 'asker', words: `Said ${mark}`, topic: topic('pay', { name: `Pay ${mark}` }) }), ...q('q2', { tenant: t, asker: 'asker', words: `Said ${mark}`, topic: topic('letters', { name: `Letters ${mark}` }) }), noteRow('q1', 'n1', 'hr', `Note ${mark}`, t),
    ];
    const wrong = (rows: Row[]) => rows.map((x) => ({ ...x, tenant_id: A }));
    const planted: Row[] = [
      ...wrong(q('q9', { tenant: B, words: 'Said OnlyA' })), { ...hrSaid('q1', '2027-01-09T09:00:00.000Z', 'Said OnlyA', B), tenant_id: A }, noteRow('q1', 'n9', 'hr', 'Note OnlyA', B, { tenant_id: A }), { ...openedRow('q1', 'hr', '2027-01-09', B), tenant_id: A, name: 'OnlyA' },
      { pk: pk(B, 'Q', 'q1'), sk: 'ONCE#hr-reply-0001', tenant_id: A, what: 'x', expires_at: 4_000_000_000 },
    ];
    const people = [TWIN(A), TWIN(B), ASKER(A), ASKER(B), { ...mine.human(B, 'asker'), sk: 'REQ#2027-01-05T08:00:00.000Z#req-x', tenant_id: A, request_id: 'req-only-a', request_type: 'bank_account', request_status: 'OPEN', created_at: OLD }];
    const calls = (w: Caller): Step[] => [list(w), list(w, { q: 'said' }), withReaders(w), one(w, 'q2'), note(w)];
    const r = play([...calls(WHO.hr), ...calls(WHO.hrB)], [...desk(A, 'OnlyA'), ...q('a-only'), ...desk(B, 'OnlyB'), ...planted], people);
    always(r);
    r.forEach((x, i) => { expect.soft(statusOf(x), `call ${i + 1}`).toBe(200); expect.soft(String(x.value?.body), `call ${i + 1}: only its own`).not.toMatch(i < 5 ? /OnlyB/ : /OnlyA|only-a/); });
    const [l, s, w, g] = r.slice(5).map(bodyOf);
    expect([ids(r[5]!), l.counts, s.total, l.choices.topics.map((t: any) => t.name).sort(), l.choices.answered_by.map((a: any) => a.name).sort()]).toEqual([['q1', 'q2'], { hr: 2, employee: 0 }, 2, ['Letters OnlyB', 'Pay OnlyB'], ['Crew OnlyB', 'Vusi OnlyB']]);
    expect(w.choose.map((c: any) => c.person_id).sort(), 'whom to choose: B\'s HR and the one named').toEqual(['hr-b', 'twin']);
    expect([w.person.manager_name, w.person.requests, w.notes.map((n: any) => n.words), w.opened.length, g.answered_by.members]).toEqual(['BossOnlyB', [], ['Note OnlyB'], 1, ['Vusi OnlyB']]);
    const [theirs, none] = [seven(WHO.hrB, 'a-only'), seven(WHO.hrB, 'no-such')].map((list_) => play(list_.map(([, x]) => x), [...desk(A, 'OnlyA'), ...q('a-only'), ...desk(B, 'OnlyB')], people)) as [Played[], Played[]];
    theirs.forEach((x, i) => expect.soft([answer(x), writes(x)], `A's id, call ${i + 1}`).toEqual([[404, bodyOf(none[i]!)], []]));
    const sent = play([reply(WHO.hrB)], [...desk(B, 'OnlyB'), ...planted], people)[0]!;
    expect(bodyOf(sent)?.error ?? '', 'a "sent already" row of A does not answer for B').not.toBe('REQUEST_USED');
    for (const body of [{ tenant_id: B }, { company: B }]) expect.soft(under(only([reply(WHO.hr, body)], [...desk(A, 'OnlyA'), ...desk(B, 'OnlyB')], people), 'MSG#', 'q1', B), 'a company in the body changes nothing').toHaveLength(1);
  });

  // ================================================================================================ AC-18

  test('AC-18 Any read or write that fails, in each of the eight calls, fails the call with one line that holds no word, name, title or topic; nothing is answered as if it were empty', async () => {
    once();
    const desk = (id: string): Row[] => [...q(id, { state: 'EMPLOYEE', handed: 'handed-a', words: 'Secret platypus' }), noteRow(id, 'n1', 'hr', 'Secret note')];
    const base = [...answered({ pay: [by.group('g1')] }), ...crew({ g1: [['member-a']] })];
    const calls: [string, (id: string) => Step][] = [
      ['list', () => list(WHO.hr, { tab: 'employee' })], ['search', () => list(WHO.hr, { tab: 'employee', q: 'secret' })], ['open', (id) => withReaders(WHO.hr, id)], ['open, outside HR', (id) => one(WHO.member, id)], ['reply', (id) => reply(WHO.hr, {}, {}, id)], ['ask back', (id) => askBack(WHO.hr, {}, {}, id)], ['note', (id) => note(WHO.hr, {}, {}, id)],
      ['hand over', (id) => assign(WHO.hr, { person_id: 'zodwa-a' }, {}, id)], ['topic', (id) => assign(WHO.hr, { topic_id: 'leave' }, {}, id)], ['limit', (id) => limit(WHO.hr, { people: ['hr-a'] }, {}, id)], ['close', (id) => close(WHO.hr, {}, {}, id)], ['late close', (id) => close(WHO.hr, { version: 9 }, {}, id)],
    ];
    for (const [name, make] of calls) {
      const good = play([make('q0')], [...base, ...desk('q0')])[0]!;
      expect(statusOf(good), `${name}: works`).toBe(name === 'late close' ? 409 : 200);
      const kinds = new Map<string, { fail: { op: string; table?: string }; n: number }>();
      for (const c of good.calls) {
        const table = /help-desk/.test(JSON.stringify(c.input)) ? 'help_desk' : /core-people/.test(JSON.stringify(c.input)) ? 'core_people' : undefined;
        if (!table && c.op !== 'ListUsersInGroup') continue;
        const k = `${c.op} ${table}`;
        kinds.set(k, { fail: { op: c.op, ...(table ? { table } : {}) }, n: (kinds.get(k)?.n ?? 0) + 1 });
      }
      const faults = [...kinds.values()].flatMap(({ fail, n }) => (fail.op === 'ListUsersInGroup' ? [fail] : Array.from({ length: n }, (_x, skip) => ({ ...fail, skip }))));
      const alone = name === 'list' || name === 'search';
      const runs = alone ? faults.flatMap((fail) => play([{ ...make('q0'), fail: { ...fail, secret: 'platypus Khumalo' }, quiet: true }], [...base, ...desk('q0')])) : play(faults.map((fail, i) => ({ ...make(`q${i}`), fail: { ...fail, secret: 'platypus Khumalo' }, quiet: true })), [...base, ...faults.flatMap((_f, i) => desk(`q${i}`))]);
      always(runs, ['platypus', 'secret', 'note of']);
      runs.forEach((r, i) => {
        expect.soft([brokeDown(r), JSON.stringify(r.value ?? '').includes('Secret')], `${name}, ${JSON.stringify(faults[i])}: fails, and shows nothing`).toEqual([true, false]);
        expect.soft(r.lines.filter((l) => /ERROR/.test(l.text) || l.level === 'error').length, `${name}, ${JSON.stringify(faults[i])}: one line`).toBe(1);
      });
      expect(faults.length, `${name}: how many were tried`).toBeGreaterThan(3);
    }
  });

  test('AC-18 A saved change is logged with the company, the question and its state, and nothing else; no email, event or month row', async () => {
    once();
    for (const [message, step, state] of [['QUESTION_ANSWERED', reply(WHO.hr), 'EMPLOYEE'], ['QUESTION_ANSWERED', askBack(WHO.hr), 'EMPLOYEE'], ['QUESTION_NOTE', note(WHO.hr), 'WAITING'], ['QUESTION_ASSIGNED', assign(WHO.hr, { person_id: 'handed-a' }), 'WAITING'], ['QUESTION_ASSIGNED', assign(WHO.hr, { topic_id: 'leave' }), 'WAITING'], ['QUESTION_LIMITED', limit(WHO.hr, { people: ['hr-a'] }), 'WAITING'], ['QUESTION_CLOSED', close(WHO.hr), 'CLOSED']] as [string, Step, string][]) {
      const r = only([step], q('q1', { more: { hr_last: 'reply' } }));
      const lines = r.lines.map((l) => JSON.parse(l.text));
      expect.soft(lines.map((l) => l.message), message).toEqual([message]);
      const { level: _l, message: _m, ...rest } = lines[0];
      expect.soft(Object.values(rest).sort(), `${message}: what it says`).toEqual([A, 'q1', state].sort());
      expect.soft((r.rows ?? []).filter((x) => /#MAIL$|#STATS$/.test(x.pk)), `${message}: no other row`).toEqual([]);
    }
    const late = only([reply(WHO.hr, { version: 8 }), 409], q('q1'));
    expect(late.lines, 'nothing is logged as done when it was not').toEqual([]);
  });

  test('AC-18 HD-01\'s older questions, with few fields, open without a crash', async () => {
    once();
    const old: Row[] = [
      { pk: pk(A, 'Q', 'old'), sk: 'HEAD', tenant_id: A, question_id: 'old', asker_id: 'sipho-a', topic_id: 'pay', topic_since: OLD, state: 'WAITING', version: 1, asked_at: OLD, waiting_since: OLD, hr_pk: pk(A, 'STATE', 'WAITING'), hr_sk: `${OLD}#old` },
      { pk: pk(A, 'Q', 'old'), sk: `MSG#${OLD}#m1`, tenant_id: A, message_id: 'm1', by: 'sipho-a', at: OLD, words: 'An older one' }, { pk: pk(A, 'QHR', 'old'), sk: `NOTE#${OLD}#n1`, tenant_id: A, note_id: 'n1', by: 'hr-a', at: OLD, words: 'An older note' },
    ];
    const r = run([[list(WHO.hr)], [one(WHO.hr, 'old')], [reply(WHO.hr, {}, {}, 'old')], [one(WHO.hr, 'bare')]], [...old, { ...old[0]!, pk: pk(A, 'Q', 'bare'), question_id: 'bare', hr_pk: undefined }]);
    expect([ids(r[0]!), bodyOf(r[1]!).title, bodyOf(r[1]!).messages[0].side, bodyOf(r[1]!).notes.length, said(r[2]!)]).toEqual([['old'], 'An older one', 'asker', 1, ['An older one', REPLY]]);
  });

  // ================================================================================================ AC-18, the description of the calls

  test('AC-18 The description of the calls: these eight say what they really answer, and no longer "not built yet"', async () => {
    once();
    const { load } = await import('js-yaml');
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const api = load(readFileSync(join(process.cwd(), '..', 'api', 'openapi.yaml'), 'utf8')) as any;
    const inFull = (x: any): any => (x?.$ref ? inFull(String(x.$ref).slice(2).split('/').reduce((o, k) => o[k], api)) : x);
    for (const [path, method, codes] of [
      ['', 'get', ['200', '400']], ['/{id}', 'get', ['200', '404']], ['/{id}/reply', 'post', ['200', '400', '404', '409']], ['/{id}/ask-back', 'post', ['200', '400', '404', '409']], ['/{id}/notes', 'post', ['200', '400', '404', '409']],
      ['/{id}/assign', 'post', ['200', '400', '404', '409']], ['/{id}/limit', 'post', ['200', '400', '404', '409']], ['/{id}/close', 'post', ['200', '400', '404', '409']],
    ] as [string, string, string[]][]) {
      const op = api.paths[`/v1/help-desk/hr/questions${path}`][method];
      const has = Object.keys(op.responses);
      expect.soft(codes.filter((c) => !has.includes(c)), `${method} ${path || 'the list'}: answers that are not written down`).toEqual([]);
      expect.soft(has, `${method} ${path || 'the list'}: it is built`).not.toContain('501');
      const schema = inFull(Object.values(inFull(op.responses['200'])?.content ?? {} as any).map((c: any) => c.schema)[0]);
      expect.soft(JSON.stringify(schema ?? null), `${method} ${path || 'the list'}: what a 200 holds`).toMatch(path === '' ? /"counts"/ : /"version"|HelpDesk|"oneOf"|"anyOf"/);
      if (method === 'post') expect.soft(Object.keys(inFull(op.requestBody)?.content ?? {}), `${method} ${path}: what to send`).toContain('application/json');
    }
    const list = api.paths['/v1/help-desk/hr/questions'].get;
    const named = [...(api.paths['/v1/help-desk/hr/questions'].parameters ?? []), ...(list.parameters ?? [])].map(inFull).filter((x: any) => x.in === 'query').map((x: any) => x.name);
    expect.soft(['tab', 'topic', 'answered_by', 'q', 'page'].filter((n) => !named.includes(n)), 'what the list can be asked').toEqual([]);
  });
});

// ================================================================================================ AC-24 (after merge, on the test system)

test.describe('NH-466 On the test system (after merge, once, at 1280)', () => {
  // Three sign-ins through the app, then some fifteen short calls, one after another. No topic is used: NH-469's test changes Marula's topics at the same time.
  test.describe.configure({ timeout: 600_000 });

  test("AC-24 @pepla-dev Marula Foods: Marula's HR finds the Packing employee's question, opens it, notes, limits and replies; the employee reads the reply and never the note, and closes it; the shop's HR gets 404", async ({ page, signIn }, testInfo) => {
    test.skip(!ON_DEV, 'Runs on pepla-dev, after merge.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once, at 1280.');
    const api = devEmployeesApi();
    type Reply = { status: number; body: any };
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
    const shop = await signInAs('E2E_HR_SHOP');
    await away();
    const hr = await signInAs('E2E_HR_FACTORY');
    await away();
    const packer = await signInAs('E2E_EMP_FACTORY');

    const stamp = Date.now().toString(36);
    const title = `NH-466 check ${stamp}`;
    const noted = `A note of the check ${stamp}`;
    const answered = `A reply of the check ${stamp}`;
    const form = await packer('GET', '/ask-form');
    const sent = await packer('POST', '/questions', { request_id: `nh466-${stamp}-ask`, words: `${title}\nMade by the check on the test system. It is closed again at the end.`, topic_id: '', seen: form.body?.none?.seen });
    expect(sent.status, `the question is sent: ${tell(sent)}`).toBe(201);
    const id = String(sent.body.id);
    const at = `/hr/questions/${id}`;

    let broke: unknown;
    try {
      // The list runs a moment behind.
      await expect(async () => {
        const found = await hr('GET', `/hr/questions?q=${stamp}`);
        expect(found.status, tell(found)).toBe(200);
        expect(found.body.questions.map((x: any) => [x.id, x.title])).toEqual([[id, title]]);
      }).toPass({ timeout: 45_000 });

      const me = String(FACTORY.people.find((p) => p.login === 'hr-factory')!.id);
      const opened = await hr('GET', `${at}?with=readers`);
      expect(opened.status, tell(opened)).toBe(200);
      const mine = opened.body.choose?.find((c: any) => c.person_id === me);
      expect(mine?.name, `HR may choose themselves: ${tell(opened)}`).toBeTruthy();
      expect(opened.body.opened.map((o: any) => o.name), 'they stand under "Who opened this"').toContain(mine.name);
      expect([opened.body.person?.job_title, opened.body.person?.start_date, Array.isArray(opened.body.person?.requests)], `the person's facts, their open requests too: ${tell(opened)}`).toEqual([expect.any(String), '2025-03-03', true]);

      const note = await hr('POST', `${at}/notes`, { request_id: `nh466-${stamp}-note`, words: noted });
      expect([note.status, note.body?.notes?.map((n: any) => n.words)], tell(note)).toEqual([200, [noted]]);
      const kept = await hr('POST', `${at}/limit`, { version: note.body.version, people: [me] });
      expect([kept.status, kept.body?.limited], tell(kept)).toEqual([200, true]);
      const back = await hr('POST', `${at}/reply`, { request_id: `nh466-${stamp}-reply`, version: kept.body.version, words: answered });
      expect([back.status, back.body?.state], tell(back)).toEqual([200, 'EMPLOYEE']);

      const missing = await shop('GET', '/hr/questions/q-nothing-here');
      expect(missing.status, tell(missing)).toBe(404);
      for (const [what, r] of [['reading', await shop('GET', at)], ['replying', await shop('POST', `${at}/reply`, { request_id: `nh466-${stamp}-x`, version: 1, words: 'Not theirs' })], ['a note', await shop('POST', `${at}/notes`, { request_id: `nh466-${stamp}-y`, words: 'Not theirs' })]] as [string, Reply][]) expect([r.status, r.body], `the shop's HR, ${what}`).toEqual([404, missing.body]);
    } catch (e) { broke = e; }
    // Closed whatever happened above. The first thing that went wrong is the one reported.
    const now = await packer('GET', `/questions/${id}`);
    const done = await packer('POST', `/questions/${id}/outcome`, { request_id: `nh466-${stamp}-done`, outcome: 'sorted', version: now.body?.version });
    if (broke) throw broke;
    expect(now.body?.messages?.map((m: any) => m.side), tell(now)).toEqual(['asker', 'hr']);
    expect(now.body.messages[1].words, 'the employee reads the reply').toBe(answered);
    expect(tell(now), 'and no word of the note').not.toContain('A note of the check');
    expect([done.status, done.body?.state], tell(done)).toEqual([200, 'CLOSED']);
  });
});
