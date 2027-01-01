import { ON_DEV, expect, test } from './support/fixtures';
import { callOf } from './support/nh-458/calls';
import {
  A, B, COMPANIES, KAGISO, LAST_DAY, LEAVE, LEFT, LETTERS, LONG_AGO, NOMSA, NOW, OLD, PAIR, PAIR_FOLK, PAY, PHONE, THABO, WHO, ZINHLE, active, answered, askBack, assign, bodyOf, by, close, confirm, copy, crew, events, free, gone, head,
  here, hrList, hrSaid, job, leaving, like, limit, list, markOf, nameOf, ok, one, own, photo, pk, play, priv, put, q, open, ready, getOne, reply, standIns, standard, statusOf, timer, topic, topics, versionRows, versions, without, wrote, type Played, type Q, type Row, type Step,
} from './support/nh-472/world';
import { FACTORY, HELP_DESK, runSeed } from './support/nh-459/seed';
import { marshall, unmarshall } from './support/nh-472/values';
import { step } from './support/nh-466/world';

/**
 * NH-472 (HD-15, red) step A: people who leave, the two people for private matters, and questions nobody can open. Spec onboarding-cards/specs/NH-472.md
 * (round 2 PASS), sections 3 to 6. What these tests pin beyond the spec is in cards/nh-472.md (T-472.n). This file: the server, AC-1 to AC-14 and AC-26,
 * run once, at 1280, before merge, with no browser (support/nh-472/play.mjs). The pages (AC-25) are in nh-472-page.spec.ts. Nothing here runs on the test
 * system: nobody is made to leave there (D-472.10).
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the functions.');

// ---------------------------------------------------------------- what holds for every step
/** Names, words, job titles, addresses and phone numbers of the made-up people, and what a sign-in or a row key looks like. */
const NEVER_LOGGED = ['Vusi', 'Khumalo', 'Words of', 'Job of', 'Topic ', 'Crew ', '@', PHONE, 'Planted', 'One more thing', 'front desk', 'TENANT#', 'sub-'];
function always(results: Played[]): void {
  const bad: string[] = [];
  for (const r of results.flatMap((x) => (x.crossed ? [x, x.crossed] : [x]))) {
    for (const c of r.calls) {
      const input = JSON.stringify(c.input);
      if (c.ai || ['network', 'sqs', 'eventbridge', 'sns', 'ses'].includes(c.service)) bad.push(`called ${c.service} ${c.op}`);
      if (c.error === 'AccessDeniedException') bad.push(`the role refuses ${c.op} ${input.slice(0, 300)}`);
      if (c.error === 'ValidationException') bad.push(`AWS refuses the request ${c.op} ${input.slice(0, 300)}`);
      if (c.write && !/help-desk/.test(input)) bad.push(`wrote outside the help desk table: ${c.service} ${c.op}`);
      if (c.write && /#MAIL"|MAIL#/.test(input)) bad.push('wrote an email');
    }
    if (r.value?.statusCode >= 400 && r.value.statusCode < 500 && wrote(r).length) bad.push(`a refused call wrote: ${wrote(r).map((c) => c.op).join(', ')}`);
    for (const l of r.lines) for (const s of NEVER_LOGGED) if (l.text.includes(s)) bad.push(`a log line holds "${s}": ${l.text.slice(0, 200)}`);
    for (const x of r.rows ?? []) {
      if (x['tenant_id'] && !String(x.pk).includes(String(x['tenant_id'])) && x['planted'] !== true) bad.push(`a row of ${String(x['tenant_id'])} under ${x.pk}`);
      if (x['day_pk'] === 'DAY#private' && x.sk !== 'PRIVATE#ACTIVE' && x['planted'] !== true) bad.push(`another row has the day key of the private people: ${x.sk}`);
    }
  }
  expect([...new Set(bad)], 'what holds for every step').toEqual([]);
}
type Want = number | 'threw' | 'ends';
/** Runs a story. A call answers 200 and work without a caller ends well, unless something else is asked for. */
function run(steps: (Step | [Step, Want])[], desk: Row[] = [], people: Row[] = [], more: Parameters<typeof play>[3] = {}): Played[] {
  const list_ = steps.map((s) => (Array.isArray(s) ? s : [s, undefined]) as [Step, Want?]);
  const r = play(list_.map(([s]) => s), desk, people, more);
  r.forEach((x, i) => {
    const [s, want] = list_[i]!;
    if (!s.event) return;
    const got: Want = x.threw ? 'threw' : (s.event as any).requestContext ? (statusOf(x) as number) : 'ends';
    const should = want ?? ((s.event as any).requestContext ? 200 : 'ends');
    if (got !== should) throw new Error(`step ${i + 1} should be ${should}, not ${got}: ${JSON.stringify(x.threw ?? bodyOf(x) ?? '').slice(0, 500)}\n${x.lines.map((l) => l.text).join('\n').slice(0, 800)}`);
  });
  always(r);
  return r;
}
const NOTHING: Step = {} as Step;
const mark = (id: string, left_on: string | null = LAST_DAY) => ({ person_id: id, name: nameOf(id), left_on });
/** What an unread mark, an emptied hand and a new version change, and nothing else. */
const rest = (h: any) => without(h, 'handed_to', 'version', 'came_back');
const nobodyHas = (h: any) => h.handed_to === null || h.handed_to === undefined;
const answeredBy = (r: Played) => (({ kind, name }) => (name ? `${kind} ${name}` : kind))(bodyOf(r).answered_by ?? {});
const cameBack = (r: Played) => bodyOf(r).came_back;
const settingsRows = (r: Played, tenant = A) => photo({ ...r, rows: r.rows.filter((x) => x.pk === pk(tenant, 'SETTINGS')) } as Played);
const questionRows = (r: Played, tenant = A) => photo({ ...r, rows: r.rows.filter((x) => new RegExp(`^TENANT#${tenant}#Q`).test(x.pk)) } as Played);
const minute = (i: number, day = '2027-01-04') => new Date(Date.parse(`${day}T06:00:00.000Z`) + i * 60_000).toISOString();
const keysOf = (c: { input: unknown }) => [...JSON.stringify(c.input).matchAll(/"sk":\{"S":"([^"]+)"\}/g)].map((m) => m[1]!);
const HANDED = (id: string, m: Q = {}) => q(id, { handed: ZINHLE, ...m });

test.describe('NH-472 step A, somebody leaves (helpDeskHr, once, at 1280)', () => {
  test.describe.configure({ timeout: 300_000 });

  // ================================================================================================ AC-1
  test('AC-1 Everything handed to Zinhle comes off her: waiting, with the employee and closed, over more than one page; one version up, nothing else moved, one event row each that no answer shows', async () => {
    once();
    const more = Array.from({ length: 7 }, (_x, i) => HANDED(`old${i}`, { state: 'CLOSED', changed: minute(i) })).flat();
    const desk = [
      ...HANDED('w1', { version: 4 }), ...HANDED('e1', { state: 'EMPLOYEE', more: { hr_last: 'ask' } }), ...HANDED('c1', { state: 'CLOSED', changed: minute(40) }), ...HANDED('l1', { limit: [ZINHLE, 'hr-a'] }), ...more,
      ...q('theirs', { handed: NOMSA }), ...q('w1', { tenant: B, handed: ZINHLE }), ...answered({}),
    ];
    const [before, r, hr, lists, mine] = run([NOTHING, leaving(ZINHLE, { pageSize: 2 }), one(WHO.hr, 'w1'), list(WHO.hr), own.one('w1')], desk, LEFT) as [Played, Played, Played, Played, Played];
    const all = ['w1', 'e1', 'c1', 'l1', ...Array.from({ length: 7 }, (_x, i) => `old${i}`)];
    for (const id of all) {
      const [was, is] = [head(before, id), head(r, id)];
      expect.soft(nobodyHas(is), `${id}: no longer hers`).toBe(true);
      expect.soft(is.version, `${id}: one version up`).toBe(was.version + 1);
      expect.soft(rest(is), `${id}: nothing else moved`).toEqual(rest(was));
      const rows = events(r, id);
      expect.soft(rows.map((x) => [x.event, x.by ?? null, JSON.stringify(x.before).includes(ZINHLE)]), `${id}: one event row`).toEqual([['left', null, true]]);
      expect.soft(JSON.stringify(rows), `${id}: without her name`).not.toContain(nameOf(ZINHLE));
    }
    expect(['w1', 'e1', 'c1', 'l1', 'old3'].map((id) => markOf(r, id)), 'the mark is on what waits, and only there').toEqual([mark(ZINHLE), null, null, mark(ZINHLE), null]);
    const others = (x: Played) => photo({ ...x, rows: x.rows.filter((y) => !(all.some((id) => y.pk === pk(A, 'Q', id)) && y.sk === 'HEAD') && y['event'] !== 'left') } as Played);
    expect(others(r), 'no other row changed: messages, the other question, company B').toEqual(others(before));
    for (const [what, x] of [['HR opens it', hr], ['the list of HR', lists], ['Sipho opens it', mine]] as const) {
      expect.soft(x.value.body, `${what}: no id, no event`).not.toMatch(new RegExp(`${ZINHLE}|"event"|"left"|"before"`));
    }
    expect(mine.value.body, 'an employee never learns of it').not.toContain('came_back');
    expect(answeredBy(hr)).toBe('nobody');
  });

  // ================================================================================================ AC-2
  const T2 = [
    topic('nomsa', { answerers: [by.name(NOMSA)] }), topic('only', { answerers: [by.group('one')] }), topic('two', { answerers: [by.group('both')] }), topic('late', { answerers: [by.name(NOMSA, '2027-01-09T08:00:00.000Z')] }),
    topic('second', { answerers: [by.name(NOMSA), by.name(ZINHLE)] }), topic('first', { answerers: [by.name(ZINHLE), by.name(NOMSA)] }), topic('lost', { answerers: [by.name(ZINHLE), by.name('left-a')] }), topic('hers', { answerers: [by.name(ZINHLE)] }),
  ];
  const under = (id: string) => T2.find((t) => t.id === id)!;
  const CREWS = crew({ one: [[ZINHLE]], both: [[ZINHLE], [KAGISO]] });
  test('AC-2 The mark goes only on a waiting question that nobody is named for now that she is gone; a topic question she was never handed gets the mark and no event row', async () => {
    once();
    const cases: [string, Row[], string, boolean, string][] = [
      ['handed, and the topic names Nomsa', HANDED('q1', { topic: under('nomsa') }), 'person', false, 'left'],
      ['handed, no topic', HANDED('q2', { topic: null }), 'nobody', true, 'left'],
      ['handed, and Nomsa may not read it: named after it was asked', HANDED('q3', { topic: under('late') }), 'nobody', true, 'left'],
      ['a topic with only her, through a group', q('q4', { topic: under('only') }), 'nobody', true, ''],
      ['a topic with only her, by name', q('q5', { topic: under('hers') }), 'nobody', true, ''],
      ['a topic with her and somebody who left before', q('q6', { topic: under('lost') }), 'nobody', true, ''],
      ['handed, and Nomsa is not on its limit', HANDED('q7', { topic: under('nomsa'), limit: [ZINHLE, 'hr-a'] }), 'nobody', true, 'left'],
    ];
    const still: [string, Row[], string][] = [
      ['a group with somebody else in it', q('s1', { topic: under('two') }), 'group'], ['the topic gives it to Nomsa first', q('s2', { topic: under('second') }), 'person'], ['Nomsa is next after her', q('s3', { topic: under('first') }), 'person'],
      ['handed to Nomsa, on her topic', q('s4', { topic: under('hers'), handed: NOMSA }), 'person'], ['she is not on its limit, so it never was hers', q('s5', { topic: under('hers'), limit: ['hr-a'] }), 'limited'],
      ['nobody was ever named', q('s6', { topic: null }), 'hr'], ['with the employee', q('s7', { state: 'EMPLOYEE', topic: under('hers') }), ''], ['closed', q('s8', { state: 'CLOSED', topic: under('hers') }), ''],
    ];
    const desk = [...topics(T2), ...CREWS, ...cases.flatMap((c) => c[1]), ...still.flatMap((c) => c[1])];
    const r = run([NOTHING, leaving(), ...cases.map((_c, i) => one(WHO.hr, `q${i + 1}`)), ...still.map((_c, i) => one(WHO.hr, `s${i + 1}`))], desk, LEFT);
    cases.forEach(([what, , kind, marked, event], i) => {
      const id = `q${i + 1}`;
      expect.soft([bodyOf(r[2 + i]!).answered_by?.kind, markOf(r[1]!, id), events(r[1]!, id).map((x) => x.event).join(), head(r[1]!, id).version, rest(head(r[1]!, id))], what)
        .toEqual([kind, marked ? mark(ZINHLE) : null, event, 2, rest(head(r[0]!, id))]);
    });
    still.forEach(([what, , kind], i) => {
      const id = `s${i + 1}`;
      expect.soft(head(r[1]!, id), `${what}: untouched`).toEqual(head(r[0]!, id));
      expect.soft(events(r[1]!, id), what).toEqual([]);
      if (kind) expect.soft(bodyOf(r[2 + cases.length + i]!).answered_by?.kind, what).toBe(kind);
    });
    expect(answeredBy(r[2]!), 'it is Nomsa’s now').toBe(`person ${nameOf(NOMSA)}`);
  });

  test('AC-2 The date in the mark is the last day of her latest job, or none; the name is the one on her record', async () => {
    once();
    for (const [what, folk, want] of [
      ['two jobs', LEFT, LAST_DAY], ['no job on record', [gone(ZINHLE)], null], ['the latest job has no last day', [gone(ZINHLE), job(ZINHLE, '2021-02-01', '2023-05-31'), job(ZINHLE, '2024-03-01')], null],
    ] as [string, Row[], string | null][]) {
      const event = leaving();
      Object.assign((event.event as any).detail, { name: 'Somebody Else', end_date: '2020-01-01', status: 'ACTIVE' });
      const [r] = run([event], [...HANDED('q1'), ...answered({})], folk);
      expect.soft(markOf(r!), what).toEqual(mark(ZINHLE, want));
    }
  });

  // ================================================================================================ AC-3
  const EVERYWHERE = [
    ...topics([topic('pay', { answerers: [by.name(ZINHLE), by.name(NOMSA, OLD)] }), topic('leave', { answerers: [by.group('one')] }), topic('letters', { answerers: [by.group('one'), by.group('both')] }), topic('tools', { answerers: [by.name(THABO)] }), topic('nobody')]),
    ...CREWS,
  ];
  const HERS = [...HANDED('w1'), ...HANDED('e1', { state: 'EMPLOYEE' }), ...HANDED('c1', { state: 'CLOSED' }), ...q('t1', { topic: LEAVE })];
  /** The table without the moments of writing. */
  const still = (r: Played) => photo(r).map((x) => x.replace(/2027-01-11T07:\d\d:\d\d\.\d{3}Z/g, 'now').replace(/"(note_id|sk)":"(NOTE#now#)?e_[a-z0-9]+"/g, '"$1":"$2"'));
  test('AC-3 The same event twice, three times, or two at once leaves the same rows: no extra version, no extra event row', async () => {
    once();
    const desk = [...EVERYWHERE, ...HERS, ...priv(PAIR)];
    const [first, second, third] = run([leaving(), leaving(), leaving()], desk, [...LEFT, ...PAIR_FOLK]) as [Played, Played, Played];
    expect([wrote(first).length > 0, wrote(second).length, wrote(third).length]).toEqual([true, 0, 0]);
    expect(photo(second)).toEqual(photo(first));
    expect(photo(third)).toEqual(photo(first));
    const [twice] = run([{ ...leaving(), cross: leaving() } as Step], desk, [...LEFT, ...PAIR_FOLK]);
    expect(twice!.crossed && ok(twice!.crossed), 'the other one ran in between and ended well').toBe(true);
    expect(still(twice!)).toEqual(still(first));
  });
  test('AC-3 Somebody else changes the question at the same moment: it is read and judged again, three times, then a fault', async () => {
    once();
    const now = (version: number, more: Q = {}) => HANDED('q1', { version, ...more }).slice(0, 1);
    const desk = [...HANDED('q1'), ...answered({})];
    const at = (races: Row[][]) => leaving(ZINHLE, { races });
    const [two] = run([at([now(2), now(3)])], desk, LEFT);
    expect([nobodyHas(head(two!)), head(two!).version, events(two!).length], 'the third try is saved').toEqual([true, 4, 1]);
    const [three] = run([[at([now(2), now(3), now(4)]), 'threw']], desk, LEFT);
    expect([head(three!).handed_to, head(three!).version, events(three!).length], 'three times too late').toEqual([ZINHLE, 4, 0]);
    const [handed] = run([at([q('q1', { version: 2, handed: NOMSA }).slice(0, 1)])], desk, LEFT);
    expect([head(handed!).handed_to, head(handed!).version, markOf(handed!), events(handed!).length], 'HR just gave it to Nomsa').toEqual([NOMSA, 2, null, 0]);
    const [written] = run([at([now(2, { state: 'EMPLOYEE', more: { hr_last: 'reply' } })])], desk, LEFT);
    expect([nobodyHas(head(written!)), head(written!).version, markOf(written!), head(written!).state], 'answered at that moment: off her, and no mark').toEqual([true, 3, null, 'EMPLOYEE']);
  });

  // ================================================================================================ AC-4
  test('AC-4 Nothing happens for somebody who is here, is back, belongs to another company or has nothing here, and a bad id ends well', async () => {
    once();
    const desk = [...EVERYWHERE, ...HERS, ...HANDED('w1', { tenant: B }), ...q('q9', { handed: 'stray-a' }), ...q('q8', { handed: 'left-b' })];
    const wrong = { ...gone('stray-a'), tenant_id: B };
    const quiet = (what: string, steps: Step[], folk: Row[]): void => {
      const r = run([NOTHING, ...steps], desk, folk);
      r.slice(1).forEach((x, i) => { expect.soft(wrote(x).length, `${what} (${i + 1}): nothing written`).toBe(0); expect.soft(photo(x), `${what} (${i + 1})`).toEqual(photo(r[0]!)); });
    };
    quiet('she is still here', [leaving()], [here(ZINHLE), job(ZINHLE, '2024-03-01', LAST_DAY)]);
    quiet('she is back', [leaving()], [here(ZINHLE, { status: 'NEW' }), job(ZINHLE, '2024-03-01', LAST_DAY)]);
    quiet('no such person, or one of company B with the event of A, or a row that says it is of B', [leaving('no-such-person'), leaving('left-b'), leaving('stray-a')], [...LEFT, wrong, gone('left-b', {}, B)]);
    quiet('has nothing here', [leaving('left-a')], []);
    quiet('a bad id', [
      ...['', null, 7, 'a#b', `${ZINHLE}#PROFILE`, 'x'.repeat(300), { S: ZINHLE }, [ZINHLE]].map((x) => leaving(x)),
      ...['', null, 'ten_', `${A}#PERSON`, A.toUpperCase(), 7, [A]].map((x) => leaving(ZINHLE, {}, x)),
      { ...leaving(), event: { ...(leaving().event as any), detail: undefined } } as Step, ...[{ tenant_id: A }, { person_id: ZINHLE }].map((detail) => ({ ...leaving(), event: { ...(leaving().event as any), detail } }) as Step), { ...leaving(), event: { ...(leaving().event as any), detail: 'left' } } as Step,
    ], LEFT);
    // The same event does its work as soon as her record says she left: the quiet above is not a function that does nothing.
    const [, , r] = run([leaving(), { put: { core_people: LEFT } } as unknown as Step, leaving()], desk, [here(ZINHLE)]);
    expect([nobodyHas(head(r!, 'w1')), head(r!, 'w1', B).handed_to], 'hers in company A, and not the one of company B under the same id').toEqual([true, ZINHLE]);
  });
  test('AC-4 Whether the help desk is switched on in the company makes no difference', async () => {
    once();
    const off: Row = { pk: `TENANT#${A}`, sk: 'PROFILE', tenant_id: A, name: 'Sunbird', status: 'ACTIVE', modules: ['onboarding'], country: 'ZA', created_at: LONG_AGO };
    for (const [what, step_, more] of [['the module is off', { put: { tenants: [off] } }, []], ['closed to staff', {}, open(A, false)]] as [string, unknown, Row[]][]) {
      const [, r] = run([step_ as Step, leaving()], [...EVERYWHERE, ...HERS, ...more], LEFT);
      expect([...['w1', 'e1', 'c1'].map((id) => nobodyHas(head(r!, id))), JSON.stringify(active(r!, 'TOPICS')).includes(ZINHLE)], what).toEqual([true, true, true, false]);
    }
  });

  // ================================================================================================ AC-5
  const THABO_FOR_KAGISO = { away_id: KAGISO, person_id: THABO, from: '2027-01-04', to: '2027-01-22', since: OLD, away_in_hr: false };
  const PLACES = [
    ...EVERYWHERE, ...standIns([THABO_FOR_KAGISO as never, { away_id: ZINHLE, person_id: NOMSA, from: '2027-01-04', to: '2027-01-22', since: OLD }, { away_id: NOMSA, person_id: ZINHLE, from: '2027-01-04', to: '2027-01-22', since: OLD }]),
  ];
  test('AC-5 She comes off topics, groups and stand-ins, on either side; an emptied group goes, also from its topics; everybody else’s entry is the same, field by field', async () => {
    once();
    const inHr = { users: hrList({ [KAGISO]: 'in' }) };
    const fresh = q('h1', { topic: null, at: '2027-01-11T06:30:00.000Z' });
    const steps = [one(WHO.thabo, 'h1'), 404] as [Step, number];
    const [no, r, again, seen] = run([steps, leaving(), steps, versions('topics')], [...PLACES, ...fresh, ...HERS], LEFT, inHr) as [Played, Played, Played, Played];
    expect([statusOf(no), statusOf(again)], 'Thabo stands in for Kagiso, who came to HR later: still none of HR’s questions').toEqual([404, 404]);
    const value = (type: string) => active(r, type).value;
    const moment = value('TOPICS').topics.find((t: any) => t.id === 'leave').hr_since;
    expect(Date.parse(moment) >= Date.parse(NOW) && Date.parse(moment) < Date.parse(NOW) + 60_000, `"${moment}" is the moment it lost its last answerer`).toBe(true);
    const was = (type: string, list_: string) => (PLACES.find((x) => x.sk === `${type}#ACTIVE`) as any).value[list_];
    const [pay, leave, letters, ...others] = was('TOPICS', 'topics');
    expect(value('TOPICS').topics).toEqual([{ ...pay, answerers: [by.name(NOMSA, OLD)] }, { ...leave, answerers: [], hr_since: moment }, { ...letters, answerers: [by.group('both')] }, ...others]);
    expect(value('GROUPS').groups).toEqual(was('GROUPS', 'groups').filter((g: any) => g.id === 'both').map((g: any) => ({ ...g, members: g.members.filter((m: any) => m.person_id === KAGISO) })));
    expect(value('STAND_INS').stand_ins).toEqual([THABO_FOR_KAGISO]);
    for (const type of ['TOPICS', 'GROUPS', 'STAND_INS']) {
      expect.soft([active(r, type).version, active(r, type).saved_by ?? null], `${type}: one new version, saved by nobody`).toEqual([2, null]);
      expect.soft(versionRows(r, type).find((x) => x.version === 2)?.value, `${type}: the version is kept too`).toEqual(value(type));
    }
    expect(statusOf(seen), 'the older versions can still be opened').toBe(200);
    expect(seen.value.body, 'a version nobody saved shows no name').not.toMatch(/undefined|sub-/);
    // Questions first, settings last, and the three in one go.
    const w = wrote(r);
    const settings = w.filter((c) => keysOf(c).some((k) => /#ACTIVE$/.test(k)));
    expect(settings.length, 'topics, groups and stand-ins in one transaction').toBe(1);
    expect(w.slice(w.indexOf(settings[0]!) + 1).filter((c) => keysOf(c).includes('HEAD')).length, 'no question after the settings').toBe(0);
  });
  test('AC-5 A setting that does not name her gets no new version, and somebody else saving at that moment keeps their change', async () => {
    once();
    const [only] = run([leaving()], [...answered({ pay: [by.name(ZINHLE)] }), ...crew({ both: [[KAGISO]] }), ...standIns([THABO_FOR_KAGISO as never])], LEFT);
    expect(['TOPICS', 'GROUPS', 'STAND_INS'].map((t) => active(only!, t).version)).toEqual([2, 1, 1]);
    const saved = (version: number, name: string): Row[] => answered({ pay: [by.name(ZINHLE)], leave: [by.name(THABO)] }).map((r) => ({ ...r, version, value: { topics: (r as any).value.topics.map((t: any) => (t.id === 'pay' ? { ...t, name } : t)) } }));
    const desk = answered({ pay: [by.name(ZINHLE)] });
    const [met] = run([leaving(ZINHLE, { races: [saved(2, 'New name'), saved(3, 'Newer name')] })], desk, LEFT);
    const pay = active(met!, 'TOPICS').value.topics.find((t: any) => t.id === 'pay');
    expect([active(met!, 'TOPICS').version, pay.name, pay.answerers, active(met!, 'TOPICS').value.topics.find((t: any) => t.id === 'leave').answerers]).toEqual([4, 'Newer name', [], [by.name(THABO)]]);
    // Somebody puts her in a group at that moment, a setting this save would not have written.
    const joins: Row[] = crew({ both: [[KAGISO], [ZINHLE]] }).map((x) => ({ ...x, version: 2 }));
    const [added] = run([leaving(ZINHLE, { races: [joins] })], [...desk, ...crew({ both: [[KAGISO]] })], LEFT);
    expect([JSON.stringify(active(added!, 'GROUPS').value).includes(ZINHLE), JSON.stringify(active(added!, 'TOPICS').value).includes(ZINHLE)], 'put in a group at that moment').toEqual([false, false]);
    const [never] = run([[leaving(ZINHLE, { races: [saved(2, 'a'), saved(3, 'b'), saved(4, 'c')] }), 'threw']], desk, LEFT);
    expect(active(never!, 'TOPICS').version, 'three times too late').toBe(4);
  });
  test('AC-5 Hired again with the same id and a sign-in, outside HR, she can open none of her old questions', async () => {
    once();
    const old = [
      ...HERS, ...HANDED('l1', { limit: [ZINHLE, 'hr-a'] }), ...HANDED('el', { state: 'EMPLOYEE', limit: [ZINHLE] }), ...HANDED('c2', { state: 'CLOSED', topic: LETTERS }), ...q('t2', { topic: PAY }), ...q('t3', { topic: LETTERS, state: 'CLOSED' }),
      ...q('n1', { topic: null, handed: null }), ...q('m1', { handed: NOMSA }),
    ];
    const ids = ['w1', 'e1', 'c1', 't1', 'l1', 'el', 'c2', 't2', 't3', 'n1', 'm1'];
    const before = ['w1', 't1', 't2', 'l1'];
    const back = here(ZINHLE, { status: 'ACTIVE' });
    const r = run([
      ...before.map((id) => one(WHO.zinhle, id)), { put: { core_people: LEFT } } as unknown as Step, leaving(), { put: { core_people: [back] } } as unknown as Step, ...ids.map((id) => [one(WHO.zinhle, id), 403] as [Step, number]),
    ], [...PLACES, ...old], [here(ZINHLE)]);
    expect(r.slice(-ids.length).map(statusOf), 'she could open them before').toEqual(ids.map(() => 403));
    const [, lists] = play([leaving(), { ...list(WHO.zinhle), put: { core_people: [back] } } as Step], [...PLACES, ...old], LEFT);
    expect(statusOf(lists!), 'nothing left on the page of questions').toBe(403);
  });

  // ================================================================================================ AC-6
  test('AC-6 It fails halfway: it throws, the next try finishes, and every mark is right', async () => {
    once();
    const folk = [...LEFT, ...PAIR_FOLK];
    const desk = [...PLACES, ...HERS, ...HANDED('w2', { topic: null }), ...priv(PAIR)];
    const [before, plain] = run([NOTHING, leaving()], desk, folk);
    const fail = (more: Record<string, unknown>): Step => leaving(ZINHLE, { fail: { op: 'TransactWriteItems', ...more } } as Partial<Step>);
    for (const skip of [1, 2, 3]) for (const once_ of [false, true]) {
      const what = `write ${skip + 1} fails, ${once_ ? 'and only that one' : 'and all after it'}`;
      const [broken, next] = run([[fail({ skip, once: once_ }), 'threw'], leaving()], desk, folk) as [Played, Played];
      expect.soft(settingsRows(broken), `${what}: the settings wait for the questions`).toEqual(settingsRows(before!));
      expect.soft(still(next), `${what}: the next try ends where one good run does`).toEqual(still(plain!));
    }
    const [broken, next] = run([[fail({ has: 'TOPICS#ACTIVE' }), 'threw'], leaving()], desk, folk) as [Played, Played];
    expect([markOf(broken, 'w1'), markOf(broken, 'w2'), markOf(broken, 't1'), active(broken, 'TOPICS').version, active(broken, 'GROUPS').version, active(broken, 'STAND_INS').version], 'the settings fail: the marks are there').toEqual([null, mark(ZINHLE), mark(ZINHLE), 1, 1, 1]);
    expect(still(next)).toEqual(still(plain!));
    for (const [what, f] of [['her record', { op: 'Query', table: 'core_people' }], ['the closed questions', { op: 'Query', has: '#STATE#CLOSED' }], ['the settings', { op: 'GetItem', has: 'GROUPS#ACTIVE' }]] as const) {
      const [bad] = run([[leaving(ZINHLE, { fail: f as never }), 'threw']], desk, folk);
      expect.soft([active(bad!, 'TOPICS').version, active(bad!, 'GROUPS').version], `${what} cannot be read: a fault, not "nothing here"`).toEqual([1, 1]);
    }
  });

  // ================================================================================================ AC-7
  const FOUND = priv(PAIR);
  test('AC-7 The daily run catches a lost event, a question handed over in the same second and somebody who never started; a switched-off sign-in changes nothing', async () => {
    once();
    const desk = [...PLACES, ...HERS, ...FOUND];
    const folk = [...LEFT, ...PAIR_FOLK];
    const [lost] = run([timer()], desk, folk);
    const [event] = run([leaving()], desk, folk);
    expect(questionRows(lost!).length, 'as after the event').toBe(questionRows(event!).length);
    for (const id of ['w1', 'e1', 'c1', 't1']) expect.soft([markOf(lost!, id), without(head(lost!, id), 'came_back'), events(lost!, id).length], `${id}: as after the event`).toEqual([markOf(event!, id), without(head(event!, id), 'came_back'), events(event!, id).length]);
    expect(JSON.stringify(['TOPICS', 'GROUPS', 'STAND_INS'].map((t) => active(lost!, t).value)), 'and off the settings').not.toContain(ZINHLE);

    // Named in one place only, with no question of her own.
    const days = { from: '2027-01-04', to: '2027-01-22', since: OLD };
    for (const [what, place] of [
      ['a topic', answered({ pay: [by.name(ZINHLE)] })], ['a group', [...answered({ pay: [by.group('both')] }), ...crew({ both: [[ZINHLE]] })]],
      ['the one away', [...answered({}), ...standIns([{ away_id: ZINHLE, person_id: NOMSA, ...days }])]], ['a stand-in', [...answered({}), ...standIns([{ away_id: NOMSA, person_id: ZINHLE, ...days }])]],
    ] as [string, Row[]][]) {
      const [r] = run([timer()], [...place, ...q('q1', { topic: PAY }), ...FOUND], folk);
      expect.soft(['TOPICS', 'GROUPS', 'STAND_INS'].some((t) => JSON.stringify(active(r!, t)?.value ?? null).includes(ZINHLE)), `named only as ${what}: taken off`).toBe(false);
      if (/topic|group/.test(what)) expect.soft(markOf(r!), `named only through ${what}: the question that waits`).toEqual(mark(ZINHLE));
    }

    const [, landed, caught] = run([NOTHING, leaving(ZINHLE, { land: { help_desk: [...HANDED('late'), ...HANDED('late2', { state: 'EMPLOYEE' })] } } as Partial<Step>), timer()], [...answered({}), ...HANDED('q1'), ...FOUND], folk) as [Played, Played, Played];
    expect([nobodyHas(head(landed, 'q1')), ...['late', 'late2'].map((id) => nobodyHas(head(caught, id))), markOf(caught, 'late')], 'handed to her as she left').toEqual([true, true, true, mark(ZINHLE)]);

    const never = [gone(NOMSA, { status: 'WITHDRAWN' }), ...PAIR_FOLK];
    const [w] = run([timer()], [...answered({ leave: [by.name(NOMSA)] }), ...q('q1', { handed: NOMSA }), ...q('q2', { topic: LEAVE }), ...FOUND], never);
    expect([nobodyHas(head(w!)), markOf(w!), markOf(w!, 'q2'), active(w!, 'TOPICS').value.topics.find((t: any) => t.id === 'leave').answerers], 'somebody who never started').toEqual([true, mark(NOMSA, null), mark(NOMSA, null), []]);

    for (const [what, zinhle, users] of [['switched off', here(ZINHLE), hrList({ [ZINHLE]: 'off' })], ['no sign-in', here(ZINHLE, { user_sub: undefined }), hrList()], ['a new person', here(ZINHLE, { status: 'NEW' }), hrList()]] as const) {
      const [before, after] = run([NOTHING, timer()], desk, [zinhle, ...PAIR_FOLK], { users: [...users] }) as [Played, Played];
      expect.soft([questionRows(after), settingsRows(after).filter((x) => !x.includes('PRIVATE#'))], `${what}: keeps everything`).toEqual([questionRows(before), settingsRows(before).filter((x) => !x.includes('PRIVATE#'))]);
    }
  });
  test('AC-7 A lost event is caught when the only thing she holds is one question, waiting or with the employee', async () => {
    once();
    for (const state of ['WAITING', 'EMPLOYEE'] as const) {
      const [r] = run([timer()], [...answered({}), ...HANDED('q1', { state }), ...FOUND], [...LEFT, ...PAIR_FOLK]);
      expect.soft(nobodyHas(head(r!)), `${state}: taken off her`).toBe(true);
    }
  });
  test('AC-7 With 1,200 closed questions, those of a leaver whose event was lost are found on the third day at the latest, wherever they are, and it starts again after the last', async () => {
    once();
    const all = Array.from({ length: 1200 }, (_x, i) => q(`c${i}`, { state: 'CLOSED', changed: minute(i, '2026-11-02'), ...([700, 1150].includes(i) ? { handed: ZINHLE } : {}) }).slice(0, 1)).flat();
    const day = (n: number) => timer(`2027-01-${11 + n}`);
    const late = { put: { help_desk: q('c3', { state: 'CLOSED', changed: minute(3, '2026-11-02'), handed: NOMSA }).slice(0, 1), core_people: [gone(NOMSA)] } } as unknown as Step;
    const r = run([day(0), day(1), day(2), late, day(3), day(4), day(5)], [...answered({}), ...all, ...FOUND], [...LEFT, ...PAIR_FOLK]);
    const off = (x: Played, id: string) => nobodyHas(head(x, id));
    expect([off(r[2]!, 'c700'), off(r[2]!, 'c1150')], 'on the third day').toEqual([true, true]);
    expect(head(r[2]!, 'c1150').version, 'once').toBe(2);
    expect(off(r.at(-1)!, 'c3'), 'the first ones have their turn again').toBe(true);
    expect(r.filter((_x, i) => i !== 3).map((x) => [...new Set(photo(x).filter((y) => /"question_id"/.test(y)).map((y) => /"came_back":\{/.test(y)))]), 'no mark on a closed one').toEqual(Array(6).fill([false]));
  });

  // ================================================================================================ AC-8
  const back = (id: string, who: string, left_on: string | null, m: Q = {}): Row[] => q(id, { topic: null, ...m, more: { ...m.more, came_back: mark(who, left_on) } });
  test('AC-8 The warnings: one for each leaver, newest first, with how many of the waiting questions this caller may read, whatever the filter; nobody outside HR gets them', async () => {
    once();
    const desk = [
      ...answered({ leave: [by.name('named-a')] }), ...back('a1', ZINHLE, '2027-01-08'), ...back('a2', ZINHLE, '2027-01-08', { topic: LEAVE }), ...back('a3', ZINHLE, '2027-01-08', { limit: ['hrtwo-a'] }), ...back('b1', NOMSA, '2027-01-10'), ...back('c1', KAGISO, '2027-01-09', { limit: ['hrtwo-a'] }),
      ...back('mine', ZINHLE, '2027-01-08', { asker: 'hr-a' }), ...q('plain', {}), ...back('x1', ZINHLE, '2027-01-08', { tenant: B }),
    ];
    const r = run([list(WHO.hr), list(WHO.hr2), list(WHO.hr, { tab: 'closed' }), list(WHO.hr, { topic: 'leave' }), list(WHO.hr, { q: 'nothing like it' }), list(WHO.named), list(WHO.hrB)], desk);
    const [z, n, k] = [[ZINHLE, '2027-01-08'], [NOMSA, '2027-01-10'], [KAGISO, '2027-01-09']].map(([id, left_on]) => (count: number) => ({ name: nameOf(id!), left_on, count })) as [(c: number) => unknown, (c: number) => unknown, (c: number) => unknown];
    expect(cameBack(r[0]!), 'not what is hidden from her, nor the one she asked herself').toEqual([n(1), z(2)]);
    expect(cameBack(r[1]!), 'somebody who may read them').toEqual([n(1), k(1), z(4)]);
    for (const i of [2, 3, 4]) expect.soft(cameBack(r[i]!), 'the filter and the tab change nothing').toEqual([n(1), z(2)]);
    expect(cameBack(r[5]!), 'somebody named outside HR').toEqual([]);
    expect(r[5]!.value.body).not.toContain(nameOf(ZINHLE));
    expect(cameBack(r[6]!), 'company B counts its own').toEqual([z(1)]);
    const [none] = run([list(WHO.hr)], q('plain'));
    expect(cameBack(none!)).toEqual([]);
  });
  test('AC-8 The mark is in no answer to somebody outside HR: not the question a named person opens, not the employee’s own list', async () => {
    once();
    const desk = [...answered({ leave: [by.name('named-a')] }), ...back('a2', ZINHLE, '2027-01-08', { topic: LEAVE })];
    const myList = { ...own.one('a2'), ...step(callOf('GET', '/questions'), WHO.sipho), fn: 'helpDeskMe' } as Step;
    const [named, mine, hr] = run([one(WHO.named, 'a2'), myList, list(WHO.hr)], desk);
    expect(cameBack(hr!), 'the question does carry the mark').toEqual([{ name: nameOf(ZINHLE), left_on: '2027-01-08', count: 1 }]);
    for (const x of [named!, mine!]) expect.soft(x.value.body).not.toMatch(new RegExp(`came_back|left_on|${nameOf(ZINHLE)}|${ZINHLE}`));
    expect(mine!.value.body, 'his list does hold the question').toContain('a2');
  });
  test('AC-8 Handing over, "everyone in HR", another topic, a reply, asking back and closing, by HR or by the employee, each take the mark away for good', async () => {
    once();
    const desk = [...answered({}), ...back('q1', ZINHLE, LAST_DAY, { topic: PAY, more: { hr_last: 'reply' } }), hrSaid('q1', '2027-01-08T10:00:00.000Z', 'An answer.')];
    const ways: [string, Step[]][] = [
      ['handed to Nomsa', [assign(WHO.hr, { person_id: NOMSA })]], ['everyone in HR', [assign(WHO.hr, { person_id: null })]], ['another topic', [assign(WHO.hr, { topic_id: 'leave' })]], ['a reply', [reply(WHO.hr)]], ['asking back', [askBack(WHO.hr)]], ['closed by HR', [close(WHO.hr)]],
      ['closed by the employee', [own.one(), own.sorted()]],
    ];
    for (const [what, steps] of ways) {
      const r = run([...steps, list(WHO.hr), own.one('q1'), own.reply('q1'), list(WHO.hr)], desk);
      const done = r[steps.length - 1]!;
      expect.soft([head(done).came_back ?? null, head(done).version, cameBack(r[steps.length]!)], `${what}: gone, one version up`).toEqual([null, 2, []]);
      expect.soft([head(r.at(-2)!).state, cameBack(r.at(-1)!)], `${what}: the employee writes back, and it does not return`).toEqual(['WAITING', []]);
    }
    const [plain] = run([assign(WHO.hr, { person_id: null })], [...answered({}), ...q('q1')]);
    expect(head(plain!).version, 'without a mark "everyone in HR" is no change').toBe(1);
    const r = run([own.one(), own.reply(), list(WHO.hr), one(WHO.hr)], desk);
    expect([cameBack(r[2]!).length, answeredBy(r[3]!)], 'the employee only adds something: still nobody’s').toEqual([1, 'nobody']);
  });
  test('AC-8 Two of one group leave on the same night: one mark, with the name of the second, and it stays the same', async () => {
    once();
    const desk = [...answered({ pay: [by.group('both')] }), ...crew({ both: [[ZINHLE], [NOMSA]] }), ...q('q1')];
    const folk = [...LEFT, gone(NOMSA), job(NOMSA, '2024-03-01', LAST_DAY)];
    // Both records say LEFT before the first event is handled, as on a real night: nobody of the group is left from the first event on.
    const [first, second, again] = run([leaving(ZINHLE), leaving(NOMSA), leaving(ZINHLE)], desk, folk) as [Played, Played, Played];
    expect([markOf(first), markOf(second), markOf(again), head(again).version]).toEqual([mark(ZINHLE), mark(ZINHLE), mark(ZINHLE), 2]);
    // One after the other: the first leaves somebody behind.
    const r = run([leaving(ZINHLE), { put: { core_people: [gone(NOMSA), job(NOMSA, '2024-03-01', LAST_DAY)] } } as unknown as Step, leaving(NOMSA), leaving(ZINHLE)], desk, LEFT);
    expect([markOf(r[0]!), markOf(r[2]!), markOf(r[3]!), head(r[3]!).version, active(r[3]!, 'GROUPS').value.groups]).toEqual([null, mark(NOMSA), mark(NOMSA), 2, []]);
  });
});

// ================================================================================================ the daily run and the private people
const ALL = [A, B, ...COMPANIES];
/** The same two people outside HR in a company, and Zinhle's own namesake there, with a question handed to her. */
function office(t: string, run_: Record<string, unknown> = {}, left = true): { desk: Row[]; folk: Row[] } {
  const n = ALL.indexOf(t);
  const sub = (id: string) => ({ user_sub: `sub-${id}-${n}` });
  return {
    desk: [...topics([topic('pay')], t), ...q('q1', { tenant: t, handed: ZINHLE }), ...priv([copy('one-p', false), copy('two-p', false)], { tenant: t, more: run_ })],
    folk: [like('one-p', sub('one'), t), like('two-p', sub('two'), t), left ? gone(ZINHLE, sub('z'), t) : here(ZINHLE, sub('z'), t), job(ZINHLE, '2024-03-01', LAST_DAY, t)],
  };
}
const offices = (ts: string[], more: (t: string, i: number) => Record<string, unknown> = () => ({})) => {
  const all = ts.map((t, i) => office(t, more(t, i)));
  return { desk: all.flatMap((x) => x.desk), folk: all.flatMap((x) => x.folk) };
};
const isDone = (r: Played, t: string) => nobodyHas(head(r, 'q1', t));
const doneOf = (r: Played, ts = ALL) => ts.filter((t) => isDone(r, t));
const tried = (r: Played, t: string) => String(active(r, 'PRIVATE', t).run_tried ?? '');
/** What was read or written of a company's questions in a step. */
const workOn = (r: Played, t: string) => r.calls.filter((c) => JSON.stringify(c.input).includes(`TENANT#${t}#STATE`)).length;
const plainPrivate = (r: Played, t = A) => without(active(r, 'PRIVATE', t), 'run_tried', 'run_done', 'closed_from');

test.describe('NH-472 step A, the daily run and the private people (helpDeskHr, once, at 1280)', () => {
  test.describe.configure({ timeout: 300_000 });

  // ================================================================================================ AC-9
  test('AC-9 It finds every company with a row for the private people, over more than one page, does each with its own rows, and leaves the version and the confirming alone', async () => {
    once();
    const { desk, folk } = offices(ALL);
    const stray = (row: Record<string, unknown>): Row => ({ planted: true, version: 1, day_pk: 'DAY#private', ...row }) as unknown as Row;
    const F = 'ten_f4720c0mpanyf000000000000f';
    const odd = [
      stray({ pk: 'TENANT#nobody#SETTINGS', sk: 'PRIVATE#ACTIVE', tenant_id: 'nobody', day_sk: '0#PRIVATE', value: { people: [] } }),
      // A row that says it is of another company: nothing is done with it, for either.
      stray({ pk: pk(F, 'SETTINGS'), sk: 'PRIVATE#ACTIVE', tenant_id: B, day_sk: `${F}#PRIVATE`, value: { people: [copy('one-p', true), copy('two-p', true)], outside_route: true } }),
    ];
    const [before, r] = run([NOTHING, timer('2027-01-11', { pageSize: 2 })], [...desk, ...odd], folk) as [Played, Played];
    expect(doneOf(r)).toEqual(ALL);
    for (const t of ALL) {
      expect.soft(plainPrivate(r, t), 'the row for the private people is the same but for the three fields of the run').toEqual(plainPrivate(before, t));
      expect.soft([active(r, 'PRIVATE', t).run_done, tried(r, t).slice(0, 10), markOf(r, 'q1', t)], 'when it began and that it was done').toEqual(['2027-01-11', '2027-01-11', mark(ZINHLE)]);
    }
    const planted = (x: Played) => photo({ ...x, rows: x.rows.filter((y) => y['planted']) } as Played);
    expect(planted(r)).toEqual(planted(before));
    expect(JSON.stringify(bodyOf(play([getOne('private')], desk, folk)[0]!)), 'the three fields are in no answer').not.toMatch(/run_|closed_from|day_/);
  });
  test('AC-9 The list of HR is read once in a run and each person’s company once; the same person id in two companies gives two answers, also in the next run', async () => {
    once();
    const all = ALL.map((t, i) => office(t, {}, i % 2 === 0));
    const staysIn = ALL.filter((_t, i) => i % 2 === 1);
    const change = { put: { core_people: [gone(ZINHLE, { user_sub: 'sub-z-1' }, B)] } } as unknown as Step;
    const [first, , second] = run([timer(), change, timer('2027-01-12')], all.flatMap((x) => x.desk), all.flatMap((x) => x.folk)) as [Played, Played, Played];
    expect(doneOf(first)).toEqual(ALL.filter((t) => !staysIn.includes(t)));
    expect(doneOf(second), 'what was read yesterday is not used today').toEqual(ALL.filter((t) => t === B || !staysIn.includes(t)));
    for (const r of [first, second]) {
      const pages = r.calls.filter((c) => c.op === 'ListUsersInGroup').map((c) => JSON.stringify(c.input));
      expect.soft([pages.length > 0, pages.length === new Set(pages).size], 'the list of HR, once').toEqual([true, true]);
      const homes = r.calls.filter((c) => !c.write && /"USER#sub-/.test(JSON.stringify(c.input))).map((c) => /USER#[^"]+/.exec(JSON.stringify(c.input))![0]);
      expect.soft(homes.length, 'and whose each of them is, once').toBe(new Set(homes).size);
    }
  });
  test('AC-9 One company always fails: the others are done, the run throws, and it goes to the back of the row', async () => {
    once();
    const [bad, ...good] = [ALL[1]!, ALL[0]!, ...ALL.slice(2)];
    const day = (d: number) => ({ run_tried: `2027-01-0${d}T05:10:00.000Z`, run_done: `2027-01-0${d}` });
    const fail = { op: 'Query', has: `TENANT#${bad}#STATE` } as never;
    const { desk, folk } = offices(ALL, (_t, i) => day(5 + (i === 0 ? 0 : i === 1 ? 1 : 2)));
    const [r] = run([[timer('2027-01-11', { fail }), 'threw']], desk, folk);
    expect(doneOf(r!)).toEqual(ALL.filter((t) => t !== bad));
    expect([tried(r!, bad).slice(0, 10), active(r!, 'PRIVATE', bad).run_done], 'it was tried and not finished').toEqual(['2027-01-11', '2027-01-06']);
    // There is time for one company only in each try, and the failing one was tried longest ago: the others still get their turn.
    const slow = offices(ALL, (t) => (t === bad ? {} : day(7)));
    const tries = run(Array.from({ length: 5 }, () => [timer('2027-01-11', { fail, slow: 25_000 }), 'threw'] as [Step, Want]), slow.desk, slow.folk);
    expect(doneOf(tries.at(-1)!), 'five tries').toEqual(ALL.filter((t) => good.includes(t)));
  });
  test('AC-9 Time runs out after three of five: the next try does the other two and not the first three again; the next day, by the calendar in South Africa, all five', async () => {
    once();
    const { desk, folk } = offices(ALL, (_t, i) => (i === 3 ? {} : { run_tried: `2027-01-0${9 - i}T05:10:00.000Z`, run_done: `2027-01-0${9 - i}` }));
    const [one_, two, same, night, next] = run([
      [timer('2027-01-11', { slow: 8_100 }), 'threw'], timer(), timer(), { ...timer(), now: '2027-01-11T21:59:00.000Z' }, { ...timer(), now: '2027-01-11T22:01:00.000Z' },
    ], desk, folk) as [Played, Played, Played, Played, Played];
    expect(doneOf(one_), 'never tried first, then the ones tried longest ago').toEqual([ALL[2], ALL[3], ALL[4]].sort((a, b) => ALL.indexOf(a!) - ALL.indexOf(b!)));
    expect([ALL[3]!, ALL[4]!, ALL[2]!].map((t) => tried(one_, t)), 'in that order').toEqual([ALL[3]!, ALL[4]!, ALL[2]!].map((t) => tried(one_, t)).sort());
    const counts = one_.lines.map((l) => { try { return Object.values(JSON.parse(l.text)).filter((v) => typeof v === 'number'); } catch { return []; } });
    expect(counts.filter((c) => c.includes(0) && c.includes(2)).length, 'one line says none failed and two were not reached').toBe(1);
    expect(doneOf(two)).toEqual(ALL);
    expect(ALL.map((t) => workOn(two, t) > 0), 'only the two').toEqual([true, true, false, false, false]);
    expect([same, night].map((x) => [ALL.filter((t) => workOn(x, t)), wrote(x).length]), 'done today').toEqual([[[], 0], [[], 0]]);
    expect([ALL.filter((t) => workOn(next, t)).length, new Set(ALL.map((t) => active(next, 'PRIVATE', t).run_done))], 'after midnight in South Africa').toEqual([5, new Set(['2027-01-12'])]);
  });
  test('AC-9 The settings are saved while the run is on: the save stands', async () => {
    once();
    const { desk, folk } = office(A);
    const saved = priv([copy('one-p', false, { phone: '011 555 0100' }), copy('two-p', false)], { version: 3 }).slice(1);
    for (const n of [1, 2]) {
      const [r] = run([timer('2027-01-11', { races: [...Array.from({ length: n }, () => []), saved] })], desk, folk);
      expect.soft(plainPrivate(r!), `before write ${n + 1}`).toEqual(JSON.parse(JSON.stringify(saved[0])));
    }
  });

  // ================================================================================================ AC-10
  test('AC-10 Saving, confirming, back to standard and the daily refresh each keep the key the run finds the company by; no other row has it', async () => {
    once();
    const folk = [...PAIR_FOLK, like(THABO)];
    const send = (id: string) => ({ person_id: id, phone: PHONE });
    const value = { people: [send('hr-a'), send(KAGISO)], outside_route: true };
    const r = run([put('private', 0, value), confirm(1), { ...timer(), put: { core_people: [like(KAGISO, { job_title: 'Cook' })] } } as Step, standard('private', 3), put('private', 4, value), timer('2027-01-12')], [...answered({}), ...open(A, false)], folk);
    const found = (x: Played) => x.rows.filter((y) => y['day_pk'] === 'DAY#private').map((y) => `${y.pk} ${y.sk}`);
    r.forEach((x, i) => expect.soft([active(x, 'PRIVATE').version, found(x)], `after step ${i + 1}`).toEqual([[1, 2, 3, 4, 5, 5][i], [`${pk(A, 'SETTINGS')} PRIVATE#ACTIVE`]]));
    expect([active(r[2]!, 'PRIVATE').value.people[1].job_title, active(r[5]!, 'PRIVATE').run_done], 'and the run did find it').toEqual(['Cook', '2027-01-12']);
  });
  test('AC-10 The test system’s seed puts the key on the private people of Marula Foods and changes nothing else of them', async () => {
    once();
    const first = runSeed();
    expect(first.code, first.stderr.slice(-300)).toBe(0);
    const world = JSON.parse(JSON.stringify(first.world));
    const before = priv([copy('x-1', true), copy('x-2', false)], { tenant: FACTORY.tenant, dayKey: false });
    world.tables[HELP_DESK] = [...(world.tables[HELP_DESK] ?? []).filter((x: any) => !x.sk.S.startsWith('PRIVATE#')), ...before.map((x) => marshall(x))];
    const second = runSeed(world);
    expect(second.code, second.stderr.slice(-300)).toBe(0);
    for (const o of [first, second]) {
      const rows = (o.tables[HELP_DESK] ?? []).map((x) => unmarshall(x as never)) as Row[];
      for (const x of rows) expect.soft(x['day_pk'] === 'DAY#private', `${x.pk} ${x.sk}`).toBe(x.sk === 'PRIVATE#ACTIVE');
    }
    const after = (second.tables[HELP_DESK] ?? []).map((x) => unmarshall(x as never)).filter((x: any) => x.sk.startsWith('PRIVATE#')) as Row[];
    expect(after.map((x) => without(x, 'day_pk', 'day_sk')).sort((a, b) => (a.sk < b.sk ? -1 : 1))).toEqual(JSON.parse(JSON.stringify([before[1], before[0]])));
    const [r] = play([timer()], after, [{ ...like('x-1', {}, FACTORY.tenant) }, like('x-2', {}, FACTORY.tenant)]);
    expect((r!.rows.find((x) => x.sk === 'PRIVATE#ACTIVE' && x.pk.includes(FACTORY.tenant)) as any).run_done, 'the run finds Marula by it').toBe('2027-01-11');
  });

  // ================================================================================================ AC-11
  const contacts = (r: Played) => bodyOf(r).people.map((p: any) => p.in_hr);
  const state = (r: Played) => { const p = active(r, 'PRIVATE'); return [p.version, p.confirmed === true, ...p.value.people.map((x: any) => x.in_hr)]; };
  const TWO_OUT = [copy(THABO, false), copy(KAGISO, false)];
  const OUT_FOLK = [like(THABO), like(KAGISO)];
  test('AC-11 A private person joins HR: after the run employees no longer read "not in HR"; confirmed stays only while the other one is outside HR', async () => {
    once();
    const joined = { users: hrList({ [KAGISO]: 'in' }) };
    for (const [what, start] of [['the daily run', timer()], ['the other one leaves, by the event', leaving('left-a')]] as [string, Step][]) {
      const [before, r, after, shown, ask] = run([own.contacts(), start, own.contacts(), getOne('private'), ready()], priv(TWO_OUT), OUT_FOLK, joined) as [Played, Played, Played, Played, Played];
      expect.soft([contacts(before), contacts(after)], `${what}: what employees read`).toEqual([[false, false], [false, true]]);
      expect.soft(state(r), `${what}: the other is outside HR, so it stays confirmed`).toEqual([3, true, false, true]);
      const p = active(r, 'PRIVATE');
      expect.soft([p.saved_by ?? null, p.confirmed_by, p.confirmed_at, p.value.outside_route, p.value.people.map((x: any) => x.phone)], `${what}: nobody saved it, and who confirmed is kept`).toEqual([null, 'sub-admin-a', '2027-01-05T08:00:00.000Z', true, [PHONE, PHONE]]);
      expect.soft(versionRows(r, 'PRIVATE').find((x) => x.version === 3)?.value, `${what}: the version is kept`).toEqual(p.value);
      expect.soft([bodyOf(shown).confirmed, bodyOf(shown).saved_by_name ?? null, bodyOf(ask).checks.private.by, bodyOf(ask).checks.private.at], `${what}: who confirmed still shows`).toEqual([true, null, nameOf('admin-a'), '2027-01-05T08:00:00.000Z']);
    }
    const [both] = run([timer()], priv(PAIR), PAIR_FOLK, joined);
    expect(state(both!), 'both in HR now: an Administrator must look again').toEqual([3, false, true, true]);
    const [off] = run([timer()], priv(TWO_OUT), OUT_FOLK, { users: hrList({ [KAGISO]: 'off' }) });
    expect(state(off!), 'in HR with the sign-in switched off is still HR').toEqual([3, true, false, true]);
    const [out] = run([timer()], priv(PAIR), PAIR_FOLK, { users: hrList({ 'hr-a': 'out' }) });
    expect(state(out!), 'no longer in HR: looked up, and not there').toEqual([3, true, false, false]);
  });
  test('AC-11 Nothing changed, nothing written; the list of HR cannot be read, nothing written and the run throws', async () => {
    once();
    const [before, same, second] = run([NOTHING, timer(), timer('2027-01-12')], priv(PAIR), PAIR_FOLK) as [Played, Played, Played];
    expect([plainPrivate(same), plainPrivate(second), versionRows(second, 'PRIVATE').length]).toEqual([plainPrivate(before), plainPrivate(before), 1]);
    const changed = [like('hr-a', { job_title: 'New job' }), like(KAGISO)];
    for (const start of [timer(), leaving('left-a')]) {
      const [r] = run([[{ ...start, fail: { op: 'ListUsersInGroup', name: 'TooManyRequestsException' } as never }, 'threw']], priv(PAIR), changed);
      expect.soft([state(r!), active(r!, 'PRIVATE').value.people.map((p: any) => p.job_title)], 'a failed read is never "not in HR"').toEqual([[2, true, true, false], ['Job of hr-a', `Job of ${KAGISO}`]]);
      expect.soft(active(r!, 'PRIVATE').run_done, 'and not done').toBeUndefined();
    }
  });
  test('AC-11 In HR, and the sign-in is gone from the record, or they left: still shown as HR, and no longer confirmed; somebody who left keeps their last copy', async () => {
    once();
    for (const [what, hr] of [['no sign-in on the record', like('hr-a', { user_sub: undefined })], ['left', like('hr-a', { status: 'LEFT', job_title: 'Changed', work_email: 'changed@nh472.example' })], ['left, without a sign-in', like('hr-a', { status: 'LEFT', user_sub: undefined })], ['never started', like('hr-a', { status: 'WITHDRAWN' })]] as [string, Row][]) {
      const [r, again] = run([timer(), timer('2027-01-12')], priv(PAIR), [hr, like(KAGISO)], { users: hrList({ 'hr-a': 'out' }) }) as [Played, Played];
      expect.soft(state(r), what).toEqual([3, false, true, false]);
      expect.soft(active(r, 'PRIVATE').value.people[0], `${what}: the last copy`).toEqual(PAIR[0]);
      expect.soft(state(again), `${what}: once`).toEqual([3, false, true, false]);
    }
  });
  test('AC-11 A new name or job keeps it confirmed, another email address does not; the refresh never confirms by itself', async () => {
    once();
    const [job_, name, mail, none] = [{ job_title: 'Head cook' }, { last_name: 'Khumalo-Dube' }, { work_email: 'other@nh472.example' }, { work_email: undefined }];
    for (const [what, change, want] of [['job', job_, true], ['name', name, true], ['email', mail, false], ['no email any more', none, false]] as [string, Record<string, unknown>, boolean][]) {
      const [r] = run([timer()], priv(PAIR), [like('hr-a'), like(KAGISO, change)]);
      const p = active(r!, 'PRIVATE').value.people[1];
      expect.soft(state(r!), what).toEqual([3, want, true, false]);
      expect.soft([p.name, p.job_title, p.email ?? null, p.phone], `${what}: the copy is new`).toEqual([what === 'name' ? 'Vusi Khumalo-Dube' : nameOf(KAGISO), what === 'job' ? 'Head cook' : `Job of ${KAGISO}`, what === 'email' ? 'other@nh472.example' : what === 'no email any more' ? null : `${KAGISO}@nh472.example`, PHONE]);
    }
    const [r] = run([timer()], priv(PAIR, { confirmed: false }), [like('hr-a'), like(KAGISO, job_)]);
    expect(state(r!), 'it was not confirmed').toEqual([3, false, true, false]);
    // Confirmed before who and when were written down: the version that was confirmed says it.
    const old = priv(PAIR, { more: { confirmed_by: undefined, confirmed_at: undefined, saved_by: 'sub-hradmin-a', saved_at: '2027-01-06T08:00:00.000Z' } });
    const [o] = run([timer()], old, [like('hr-a'), like(KAGISO, job_)]);
    expect([active(o!, 'PRIVATE').confirmed, active(o!, 'PRIVATE').confirmed_by, active(o!, 'PRIVATE').confirmed_at]).toEqual([true, 'sub-hradmin-a', '2027-01-06T08:00:00.000Z']);
    // An Administrator saves at the same moment: theirs stands, refreshed.
    const theirs = priv([copy('hr-a', true), copy(THABO, false)], { version: 3 });
    const [m] = run([timer('2027-01-11', { races: [[], theirs] })], priv(PAIR), [like('hr-a'), like(KAGISO, job_), like(THABO)]);
    expect([active(m!, 'PRIVATE').version, active(m!, 'PRIVATE').value.people.map((p: any) => p.person_id)]).toEqual([3, ['hr-a', THABO]]);
  });
  test('AC-11 Confirming says who and when on the row, and not in its answer', async () => {
    once();
    const [r, again] = run([confirm(1), [confirm(1), 409]], priv(PAIR, { confirmed: false, version: 1 }), PAIR_FOLK) as [Played, Played];
    const p = active(r, 'PRIVATE');
    expect([p.confirmed, p.confirmed_by, p.confirmed_at === p.saved_at, statusOf(again)]).toEqual([true, 'sub-admin-a', true, 409]);
    expect(JSON.stringify(bodyOf(r).value)).not.toContain('confirmed');
  });

  test('AC-11 The refresh after somebody left keeps how far the daily run came', async () => {
    once();
    const notes = { run_tried: '2027-01-10T05:10:00.000Z', run_done: '2027-01-10', closed_from: '2026-12-01T06:00:00.000Z#c7' };
    const [r] = run([leaving('left-a')], priv(PAIR, { more: notes }).map((x) => (x.sk === 'PRIVATE#ACTIVE' ? { ...x, ...notes } : x)), [like('hr-a'), like(KAGISO, { job_title: 'Head cook' })]);
    const p = active(r!, 'PRIVATE');
    expect(p.version, 'the refresh wrote').toBe(3);
    expect({ run_tried: p.run_tried, run_done: p.run_done, closed_from: p.closed_from }).toEqual(notes);
  });

  // ================================================================================================ AC-12
  const notices = (r: Played) => bodyOf(r).notices.map((n: any) => ({ code: n.code, person_id: n.person_id, name: n.name, on: n.on ?? null, place: n.place }));
  const both = (w = WHO.admin, more: Partial<Step> = {}) => [getOne('private', w, more), ready(w, more)];
  const about = (code: string, id = KAGISO, on: string | null = null, place = 'second') => ({ code, person_id: id, name: nameOf(id), on, place });
  test('AC-12 The notices: each kind, on its day in South Africa, in its order, for the first and the second person; worked out at each read', async () => {
    once();
    const k = (more: Record<string, unknown> = {}) => like(KAGISO, more);
    const until = (end?: string, start = '2024-03-01') => job(KAGISO, start, end);
    const midnight = '2027-01-10T22:00:00.000Z';
    const cases: [string, Row[], unknown[], (Record<string, 'in' | 'out' | 'off'>)?, string?][] = [
      ['nothing to say', [k(), until()], []],
      ['no job on record', [k()], []],
      ['leaves later', [k(), until('2027-01-31')], [about('LEAVES', KAGISO, '2027-01-31')]],
      ['leaves today', [k(), until('2027-01-11')], [about('LEAVES', KAGISO, '2027-01-11')], {}, midnight],
      ['their day was today until a moment ago', [k(), until('2027-01-10')], [about('LEAVES', KAGISO, '2027-01-10')], {}, '2027-01-10T21:59:00.000Z'],
      ['their day is over, not yet marked as gone', [k(), until('2027-01-10')], [], {}, midnight],
      ['an older job ended', [k(), until('2023-05-31', '2021-02-01'), until(undefined, '2024-03-01')], []],
      ['the leaving was cancelled', [k(), until(undefined)], []],
      ['left', [k({ status: 'LEFT' }), until(LAST_DAY)], [about('LEFT', KAGISO, LAST_DAY)]],
      ['never started', [k({ status: 'WITHDRAWN' })], [about('LEFT')]],
      ['no sign-in', [k({ user_sub: undefined })], [about('NO_SIGN_IN')]],
      ['leaves, and has no sign-in: the first that fits', [k({ user_sub: undefined }), until('2027-01-31')], [about('LEAVES', KAGISO, '2027-01-31')]],
      ['left, and has no sign-in', [k({ user_sub: undefined, status: 'LEFT' }), until(LAST_DAY)], [about('LEFT', KAGISO, LAST_DAY)]],
    ];
    for (const [what, folk, want, users, now] of cases) {
      const r = run(both(WHO.admin, now ? { now } : {}), priv(PAIR), [like('hr-a'), ...folk], { users: hrList(users) });
      r.forEach((x, i) => expect.soft(notices(x), `${what} (${['Private matters', 'Open to staff'][i]})`).toEqual(want));
    }
    const first = run(both(), priv([copy(KAGISO, false), copy('hr-a', true)]), [like('hr-a'), k(), until('2027-01-31')]);
    first.forEach((x) => expect.soft(notices(x)).toEqual([about('LEAVES', KAGISO, '2027-01-31', 'first')]));
    const two = run(both(), priv(PAIR), [like('hr-a', { user_sub: undefined }), k({ status: 'LEFT' }), until(LAST_DAY)]);
    two.forEach((x) => expect.soft(notices(x), 'one for each').toEqual([about('NO_SIGN_IN', 'hr-a', null, 'first'), about('LEFT', KAGISO, LAST_DAY)]));
  });
  test('AC-12 Joined HR, also before the copy is refreshed, and only when the other one is HR as well; a switched-off sign-in; HR itself gets none', async () => {
    once();
    const seen = (desk: Row[], folk: Row[], users: Record<string, 'in' | 'out' | 'off'>, w = WHO.admin) => run(both(w).slice(0, w === WHO.admin ? 2 : 1), desk, folk, { users: hrList(users) }).map((x) => notices(x).filter((n: any) => n.person_id === KAGISO));
    for (const x of seen(priv(PAIR), PAIR_FOLK, { [KAGISO]: 'in' })) expect.soft(x, 'the copy still says "not in HR"').toEqual([about('JOINED_HR')]);
    for (const x of seen(priv([PAIR[0], copy(KAGISO, true)], { confirmed: false }), PAIR_FOLK, { [KAGISO]: 'in' })) expect.soft(x, 'after the refresh').toEqual([about('JOINED_HR')]);
    for (const x of seen(priv(PAIR), [...PAIR_FOLK, job(KAGISO, '2019-03-01', '2023-05-31')], { [KAGISO]: 'in' })) expect.soft(x, 'the last day of a job long ago is not sent with it').toEqual([about('JOINED_HR')]);
    for (const x of seen(priv(TWO_OUT), OUT_FOLK, { [KAGISO]: 'in' })) expect.soft(x, 'the other one is outside HR').toEqual([]);
    for (const x of seen(priv(PAIR), [...PAIR_FOLK, job(KAGISO, '2024-03-01', '2027-01-31')], { [KAGISO]: 'in' })) expect.soft(x, 'leaving comes first').toEqual([about('LEAVES', KAGISO, '2027-01-31')]);
    // The function can look up a switched-off sign-in for people in HR only (T-472.6).
    const off = run(both(), priv(PAIR), PAIR_FOLK, { users: hrList({ 'hr-a': 'off' }) });
    off.forEach((x) => expect.soft(notices(x)).toEqual([about('NO_SIGN_IN', 'hr-a', null, 'first')]));
    const [hr] = run([getOne('private', WHO.hr)], priv(PAIR), [like('hr-a'), like(KAGISO), job(KAGISO, '2024-03-01', '2027-01-31')]);
    expect([bodyOf(hr!).notices, bodyOf(hr!).value.people.length], 'who is leaving is for Administrators only').toEqual([[], 2]);
    expect(hr!.value.body).not.toContain('2027-01-31');
    const [hrAdmin] = run([getOne('private', WHO.hrAdmin)], priv(PAIR), [like('hr-a'), like(KAGISO), job(KAGISO, '2024-03-01', '2027-01-31')]);
    expect(notices(hrAdmin!).length, 'an Administrator who is in HR too').toBe(1);
    const [bad] = play([getOne('private', WHO.admin, { fail: { op: 'ListUsersInGroup' } as never })], priv(PAIR), PAIR_FOLK);
    expect(ok(bad!) && statusOf(bad!) === 200, 'the list of HR cannot be read: a fault, not "nothing to say"').toBe(false);
  });
  test('AC-12 Without two private people there is nothing to say, and HR and Administrators still read the page', async () => {
    once();
    const r = run([getOne('private'), ready(), getOne('private', WHO.hr)], answered({}));
    expect(r.map((x) => bodyOf(x).notices)).toEqual([[], [], []]);
  });
});

// ================================================================================================ questions nobody can open
const stuck = (r: Played) => bodyOf(r).stuck;
const HR_ONLY = (...names: string[]) => ({ users: hrList(Object.fromEntries(['hr-a', 'hradmin-a', 'hrtwo-a', 'hrthree-a', 'paperless-a', 'nameless-a'].map((n) => [n, names.includes(n) ? 'in' : 'out']))) });
const person = (id: string) => ({ person_id: id, name: nameOf(id) });

test.describe('NH-472 step A, questions nobody can open (helpDeskHr, once, at 1280)', () => {
  test.describe.configure({ timeout: 300_000 });
  const LOST = (id = 'q1', m: Q = {}) => q(id, { limit: [ZINHLE], ...m });

  // ================================================================================================ AC-13
  test('AC-13 A limited question whose last reader left: its id and its date, and nothing else about it; the people in HR to choose from', async () => {
    once();
    const day = (d: string) => ({ at: `${d}T08:00:00.000Z` });
    const desk = [
      ...answered({ pay: [by.name(NOMSA)] }), ...LOST('q2', day('2027-01-06')), ...LOST('q1', day('2027-01-05')), ...LOST('q3', { state: 'EMPLOYEE', at: '2027-01-06T22:30:00.000Z', more: { asked_at: '2027-01-06T22:30:00.000Z' } }), ...LOST('done', { state: 'CLOSED' }),
      ...LOST('hers', { limit: [ZINHLE, NOMSA] }), ...LOST('hr', { limit: ['hrtwo-a'] }), ...LOST('off', { limit: ['hrthree-a'], ...day('2027-01-04') }), ...LOST('nosign', { limit: ['nosignin-a'], ...day('2027-01-03') }), ...q('plain'), ...LOST('q1', { tenant: B }),
    ];
    const [r, admin] = run([ready(), [one(WHO.admin, 'q1'), 403]], desk, LEFT, { users: [...HR_ONLY('hr-a', 'hrtwo-a').users.filter((u) => !u.sub.includes('hrthree')), { sub: 'sub-hrthree-a', email: 'x@nh472.example', groups: ['hr_staff'], enabled: false }] }) as [Played, Played];
    expect(stuck(r).limited).toEqual([['nosign', '2027-01-03'], ['off', '2027-01-04'], ['q1', '2027-01-05'], ['q2', '2027-01-06'], ['q3', '2027-01-07']].map(([id, asked_on]) => ({ id, asked_on })));
    expect(stuck(r).only_hr).toEqual([]);
    expect([...stuck(r).hr_people].sort((a: any, b: any) => (a.person_id < b.person_id ? -1 : 1))).toEqual([person('hr-a'), person('hrtwo-a')]);
    expect(Object.keys(stuck(r)).filter((k) => !['limited', 'only_hr', 'hr_people', 'more'].includes(k)), 'nothing else').toEqual([]);
    expect(r.value.body, 'not who asked, about what, or who could read it').not.toMatch(/sipho|Words of|nosignin|zinhle|WAITING|EMPLOYEE/i);
    expect(statusOf(admin), 'an Administrator still cannot open it').toBe(403);
    const [none] = run([ready()], [...answered({}), ...q('plain')], []);
    expect([stuck(none!).limited, stuck(none!).only_hr, stuck(none!).hr_people], 'nothing stuck, nobody named').toEqual([[], [], []]);
  });
  test('AC-13 At most twenty, the oldest first, and that there are more; HR and employees get none of it; a failed read is a fault', async () => {
    once();
    const many = (n: number) => Array.from({ length: n }, (_x, i) => LOST(`s${String(i).padStart(2, '0')}`, { at: `2027-01-05T08:${String(59 - i).padStart(2, '0')}:00.000Z` })).flat();
    const [r, hr, emp, named] = run([ready(WHO.admin, { pageSize: 7 }), [ready(WHO.hr), 403], [ready(WHO.sipho), 403], [ready(WHO.named), 403]], [...answered({}), ...many(23)], LEFT) as [Played, Played, Played, Played];
    expect(stuck(r).limited.map((x: any) => x.id)).toEqual(Array.from({ length: 20 }, (_x, i) => `s${String(22 - i).padStart(2, '0')}`));
    expect([JSON.stringify(stuck(r)).includes('"more":true'), hr, emp, named].map((x) => (typeof x === 'boolean' ? x : bodyOf(x as Played).stuck))).toEqual([true, undefined, undefined, undefined]);
    const [twenty] = run([ready()], [...answered({}), ...many(20)], LEFT);
    expect([stuck(twenty!).limited.length, JSON.stringify(stuck(twenty!)).includes('"more":true')], 'exactly twenty').toEqual([20, false]);
    for (const f of [{ op: 'Query', has: '#STATE#EMPLOYEE' }, { op: 'ListUsersInGroup' }, { op: 'Query', has: '#STATE#WAITING' }]) {
      const [bad] = play([ready(WHO.admin, { fail: f as never })], [...answered({}), ...many(1)], LEFT);
      expect.soft(bad!.threw || statusOf(bad!) >= 500, `${JSON.stringify(f)}: never "none"`).toBeTruthy();
    }
  });
  test('AC-13 The Administrator gives it to people in HR: open to them and nobody else, and gone from the page; who asked it is left out without a word', async () => {
    once();
    const asked = (m: Q = {}) => [...answered({}), ...LOST('q1', m)];
    const [r, hr, no, after] = run([free(['hr-a']), one(WHO.hr), [one(WHO.hr2), 404], ready()], asked(), LEFT) as [Played, Played, Played, Played];
    expect([bodyOf(r), head(r).limit, head(r).version, statusOf(hr), statusOf(no), stuck(after).limited]).toEqual([{}, ['hr-a'], 2, 200, 404, []]);
    const [two, lerato] = run([free(['hr-a', 'hrtwo-a']), [one(WHO.hr), 404]], asked({ asker: 'hr-a' }), LEFT) as [Played, Played];
    expect([bodyOf(two), head(two).limit, statusOf(lerato)], 'Hr-a asked it: only the other one, and the answer is the same').toEqual([{}, ['hrtwo-a'], 404]);
    const [alone, saved] = run([[free(['hr-a']), 400], NOTHING], asked({ asker: 'hr-a' }), LEFT) as [Played, Played];
    expect(bodyOf(alone), 'alone: refused, without a reason').toEqual({ error: 'INVALID_FIELD', field: 'people' });
    expect(head(saved), 'nothing saved').toEqual(JSON.parse(JSON.stringify(LOST('q1', { asker: 'hr-a' })[0])));
    for (const [what, people] of [['somebody outside HR', ['hrtwo-a', NOMSA]], ['company B', ['hrtwo-a', 'hr-b']], ['nobody we know', ['hrtwo-a', 'no-such']], ['somebody who left', ['hrtwo-a', ZINHLE]], ['nobody', []], ['no list', 'hr-a'], ['everyone', null]] as [string, unknown][]) {
      const [bad] = run([[free(people), 400]], asked(), LEFT);
      expect.soft([bodyOf(bad!), head(bad!).limit, head(bad!).version], `${what}: the whole call`).toEqual([{ error: 'INVALID_FIELD', field: 'people' }, [ZINHLE], 1]);
    }
    const [usual] = run([[limit(WHO.hr, { people: ['hr-a', 'sipho-a'] }), 400]], [...answered({}), ...q('q1')], []);
    expect(bodyOf(usual!).code, 'HR itself is still told why').toBe('CANNOT_READ');
  });
  test('AC-13 Somebody in HR whose sign-in is switched off cannot be the one it is given to', async () => {
    once();
    const users = [...HR_ONLY('hr-a').users, { sub: 'sub-hrtwo-a', email: 'x@nh472.example', groups: ['hr_staff'], enabled: false }];
    const [seen, r] = run([ready(), [free(['hrtwo-a']), 400]], [...answered({}), ...LOST()], LEFT, { users });
    expect(stuck(seen!).hr_people, 'not offered either').toEqual([person('hr-a')]);
    expect([head(r!).limit, head(r!).version]).toEqual([[ZINHLE], 1]);
  });
  test('AC-13 Whoever asks is offered only when there is nobody else to choose', async () => {
    once();
    const desk = [...answered({}), ...LOST()];
    const [with_] = run([ready(WHO.hrAdmin)], desk, LEFT, HR_ONLY('hr-a', 'hradmin-a'));
    expect(stuck(with_!).hr_people).toEqual([person('hr-a')]);
    const [alone] = run([ready(WHO.hrAdmin)], desk, LEFT, HR_ONLY('hradmin-a'));
    expect(stuck(alone!).hr_people).toEqual([person('hradmin-a')]);
    const [nobody] = run([ready()], desk, LEFT, HR_ONLY());
    expect([stuck(nobody!).hr_people, stuck(nobody!).limited.length]).toEqual([[], 1]);
  });

  // ================================================================================================ AC-14
  test('AC-14 The only person in HR asked something herself: a date and no id; with somebody else who may read it, nothing', async () => {
    once();
    const asked = (m: Q = {}) => q('own', { asker: 'hr-a', topic: null, at: '2027-01-06T22:30:00.000Z', ...m });
    const seen = (desk: Row[], users = HR_ONLY('hr-a'), folk: Row[] = LEFT) => stuck(run([ready()], [...answered({ leave: [by.name(NOMSA)], letters: [by.name(ZINHLE)] }), ...desk], folk, users)[0]!);
    const alone = [{ asked_on: '2027-01-07' }];
    expect(seen(asked())).toEqual({ limited: [], only_hr: alone, hr_people: [] });
    expect.soft(seen(asked({ topic: LETTERS })).only_hr, 'the one named for it left').toEqual(alone);
    expect.soft(seen([...asked(), ...q('other', { topic: null })]).only_hr, 'what others asked is not in it').toEqual(alone);
    for (const [what, desk, users] of [
      ['a second person in HR', asked(), HR_ONLY('hr-a', 'hrtwo-a')], ['Nomsa is named for its topic', asked({ topic: LEAVE, at: '2027-01-08T08:00:00.000Z' }), HR_ONLY('hr-a')], ['handed to Nomsa', asked({ handed: NOMSA }), HR_ONLY('hr-a')],
      ['with the employee', asked({ state: 'EMPLOYEE' }), HR_ONLY('hr-a')], ['closed', asked({ state: 'CLOSED' }), HR_ONLY('hr-a')], ['she is not in HR any more', asked(), HR_ONLY('hrtwo-a')],
    ] as [string, Row[], ReturnType<typeof HR_ONLY>][]) expect.soft(seen(desk, users).only_hr, what).toEqual([]);
    const off = { users: [...HR_ONLY('hr-a').users, { sub: 'sub-hrtwo-a', email: 'x@nh472.example', groups: ['hr_staff'], enabled: false }] };
    expect.soft(seen(asked(), off).only_hr, 'the second one’s sign-in is switched off').toEqual(alone);
    expect.soft(seen(asked(), HR_ONLY('hr-a', 'hrtwo-a'), [...LEFT, gone('hrtwo-a')]).only_hr, 'the second one left').toEqual(alone);
  });

  test('AC-14 A group member who may read it means it is not stuck; somebody named too late to read it does not; two such questions, two dates', async () => {
    once();
    const asked = (id: string, m: Q = {}) => q(id, { asker: 'hr-a', topic: null, at: '2027-01-06T08:00:00.000Z', ...m });
    const seen = (desk: Row[]) => stuck(run([ready()], desk, LEFT, HR_ONLY('hr-a'))[0]!).only_hr;
    const grouped = topic('grouped', { answerers: [by.group('one')] });
    expect.soft(seen([...topics([grouped]), ...crew({ one: [[NOMSA]] }), ...asked('own', { topic: grouped })]), 'named through a group').toEqual([]);
    const late = topic('late', { answerers: [by.name(NOMSA, '2027-01-07T08:00:00.000Z')] });
    expect.soft(seen([...topics([late]), ...asked('own', { topic: late })]), 'named after it was asked').toEqual([{ asked_on: '2027-01-06' }]);
    expect.soft(seen([...answered({}), ...asked('one'), ...asked('two', { at: '2027-01-07T08:00:00.000Z' })]).map((x: any) => x.asked_on).sort(), 'two questions').toEqual(['2027-01-06', '2027-01-07']);
  });
});
