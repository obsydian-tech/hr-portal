import { ON_DEV, expect, test } from './support/fixtures';
import { mark, question, type Row } from './support/nh-458/world';
import { signedOut, type World } from './support/nh-459/world';
import { FACTORY } from './support/nh-459/seed';
import { partsOf } from './support/nh-460/world';
import { devEmployeesApi, watchIdToken } from './support/nh-411/company-name';
import {
  A, B, OLD, ONLY_IN, T, WHO,
  active, bodyOf, getAll, getOne, library, oneOf, people, peopleReads, play, put, read, saved, settingRows, someone, standard, statusOf, today, versions, writes,
  type Desk, type Played, type Step,
} from './support/nh-469/world';

/**
 * NH-469 (HD-12, red): an Administrator changes the help desk's topics, who answers them, and the extra questions. Spec
 * onboarding-cards/specs/NH-469.md (spec check round 2 PASS). What these tests pin beyond the spec is in cards/nh-469.md (T-469.n).
 *
 * This file: AC-1 to AC-11, the server. They run the real helpDeskHr and helpDeskMe in one plain Node process against nh-458's stand-in AWS, which
 * refuses whatever the calling function's own role would refuse. They run once, at 1280, before merge, with no browser.
 * AC-12 to AC-14, the pages, are in nh-469-page.spec.ts. AC-15, the one dev test, is at the end here.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs a function.');
const clone = <V>(v: V): V => JSON.parse(JSON.stringify(v)) as V;

// ---------------------------------------------------------------- the topics a story starts with

let standardTopics: { topics: any[] } | null = null;
/** The standard topics as the code itself answers them. NH-460 pins their words; nothing here does. */
function topics(change: (t: { topics: any[] }) => void = () => {}): { topics: any[] } {
  standardTopics ??= oneOf(play([getOne('topics')])[0]!, 'topics')?.value;
  expect(standardTopics?.topics?.length, 'the standard topics could be read').toBeGreaterThan(5);
  const v = clone(standardTopics!);
  change(v);
  return v;
}
const at = (v: { topics: any[] }, id: string): any => v.topics.find((t) => t.id === id);
const byPerson = (id: string, since?: unknown) => ({ kind: 'person', id, ...(since === undefined ? {} : { since }) });
const byGroup = (id: string, since?: unknown) => ({ kind: 'group', id, ...(since === undefined ? {} : { since }) });
/** The topics with these answerers, by topic id. */
const answered = (by: Record<string, unknown[]>, change: (t: { topics: any[] }) => void = () => {}) =>
  topics((v) => { for (const [id, a] of Object.entries(by)) at(v, id).answerers = a; change(v); });
const group = (id: string | undefined, name: string, ...members: (string | Record<string, unknown>)[]) =>
  ({ ...(id === undefined ? {} : { id }), name, members: members.map((m) => (typeof m === 'string' ? { person_id: m, since: OLD } : m)) });
const G1 = 'g-aaaaaaaaa1';
const G2 = 'g-bbbbbbbbb2';
const G3 = 'g-ccccccccc3';
const OPEN: Row[] = [...saved(A, 'OPEN', { open: true }), ...saved(B, 'OPEN', { open: true })];

// ---------------------------------------------------------------- what every answer keeps to

/** Words that may never be in a log line: every name in the stand-in store carries one of these. */
const NAMES = [mark(A), mark(B), 'First-', 'Marked', '@nh458.example'];
function always(results: Played[], secrets: string[] = []): void {
  const bad: string[] = [];
  for (const r of results) {
    if (r.value?.statusCode !== undefined && Object.entries(r.value.headers ?? {}).find(([k]) => k.toLowerCase() === 'cache-control')?.[1] !== 'no-store') bad.push(`no "no-store" on ${r.value.statusCode}`);
    for (const c of r.calls) {
      if (c.ai || ['network', 'postmark', 'sqs', 's3'].includes(c.service)) bad.push(`called ${c.service} ${c.op}`);
      if (c.error === 'AccessDeniedException') bad.push(`the role refuses ${c.op} ${JSON.stringify(c.input).slice(0, 300)}`);
      if (c.service === 'dynamodb' && /Delete/.test(c.op)) bad.push(`deletes: ${c.op}`);
    }
    if (typeof r.value?.statusCode === 'number' && r.value.statusCode >= 400 && writes(r).some((c) => !c.error)) bad.push(`a ${r.value.statusCode} wrote`);
    for (const l of r.lines) for (const m of [...NAMES, ...secrets]) if (l.text.includes(m)) bad.push(`a log line holds "${m}": ${l.text.slice(0, 200)}`);
  }
  expect([...new Set(bad)], 'what holds for every answer').toEqual([]);
}
const say = (r: Played) => `${statusOf(r)} ${JSON.stringify(bodyOf(r) ?? r.threw ?? '').slice(0, 500)}`;
const ok = (r: Played, what: string) => expect(statusOf(r), `${what}: ${say(r)}`).toBe(200);
/** "open": not refused and nothing thrown. What the question call answers is HD-09's business. */
const gate = (r: Played): string => (r.threw ? `threw ${r.threw.name}` : [401, 403, 404].includes(r.value?.statusCode) ? String(r.value.statusCode) : typeof r.value?.statusCode === 'number' ? 'open' : 'no answer');
/** A 400 with a problem at this place (or inside it), and this code when the spec names one. */
function refusedAt(r: Played, place: (string | number)[], code?: string): string {
  if (statusOf(r) !== 400 || bodyOf(r)?.error !== 'INVALID_SETTING') return `not refused: ${say(r)}`;
  const list: { path: unknown; code: unknown }[] = bodyOf(r).problems ?? [];
  const here = list.filter((p) => place.every((x, i) => partsOf(p.path)[i] === String(x)));
  if (!here.length) return `no problem at ${place.join('.')}: ${say(r)}`;
  if (code && !here.some((p) => p.code === code)) return `not ${code}: ${say(r)}`;
  if (!code && !here.every((p) => typeof p.code === 'string' && p.code !== '')) return `no code: ${say(r)}`;
  return 'refused';
}
const place = (v: { topics: any[] }, id: string, ...more: (string | number)[]) => ['topics', v.topics.findIndex((t) => t.id === id), ...more];
const answererOf = (r: Played, id: string, tenant = A): any => active(r, 'TOPICS', tenant)?.value.topics.find((t: any) => t.id === id)?.answerers;
const groupsIn = (r: Played, tenant = A): any[] => active(r, 'GROUPS', tenant)?.value.groups;

test.describe('NH-469 topics and who answers (runs helpDeskHr and helpDeskMe once, at 1280)', () => {
  test.describe.configure({ timeout: 300_000 });

  // ------------------------------------------------------------------------------------------------ AC-1

  const Q = (id: string, topic: string, since: string, more: Record<string, unknown> = {}): Row[] => question(A, id, { asker: 'emp2-a', topic, since, ...more });
  const QUESTIONS: Row[] = [
    ...Q('q-before', 'pay', T.before), ...Q('q-after', 'pay', T.after), ...Q('q-leave', 'leave', T.after), ...Q('q-handed', 'pay', T.after, { handed: 'handed-a' }),
    ...Q('q-limited', 'pay', T.after, { limit: ['hr-a'] }), ...Q('q-own', 'pay', T.after, { asker: 'admin-a' }),
  ];
  const ALL_Q = ['q-before', 'q-after', 'q-leave', 'q-handed', 'q-limited', 'q-own'];

  test('AC-1 Name a person: "since" is the save\'s time; they read a Pay question from after it, none from before, none on another topic; everyone else reads what they did before', async () => {
    once();
    const others = [WHO.hr, WHO.hrAdmin, WHO.admin, WHO.emp, WHO.manager, WHO.other];
    const walk = (by: typeof WHO.hr): Step[] => ALL_Q.map((q) => read(q, by));
    const want = answered({ pay: [byPerson('named-a')] });
    const steps = [...walk(WHO.named), ...others.flatMap(walk), put('topics', 0, want, WHO.admin, { now: T.save }), getOne('topics', WHO.admin), ...walk(WHO.named), ...others.flatMap(walk)];
    const r = play(steps, [...OPEN, ...QUESTIONS]);
    always(r);
    const n = ALL_Q.length * (1 + others.length);
    ok(r[n]!, 'the save');
    expect(answererOf(r[n]!, 'pay'), 'the saved answerer').toEqual([{ kind: 'person', id: 'named-a', since: T.save }]);
    expect(active(r[n]!, 'TOPICS').saved_at, 'the same moment as the save').toBe(T.save);
    expect(oneOf(r[n + 1]!, 'topics')?.value, 'read back').toEqual(bodyOf(r[n]!).value);
    const seen = (from: number) => Object.fromEntries(ALL_Q.map((q, i) => [q, gate(r[from + i]!)]));
    expect(Object.values(seen(0)), 'before the save they can read none').toEqual(ALL_Q.map(() => '403'));
    expect(seen(n + 2), 'after it, one').toEqual({ 'q-before': '404', 'q-after': 'open', 'q-leave': '404', 'q-handed': 'open', 'q-limited': '404', 'q-own': 'open' });
    others.forEach((o, i) => {
      const [was, now] = [ALL_Q.length * (1 + i), n + 2 + ALL_Q.length * (1 + i)];
      expect.soft(seen(now), `${o.sub} reads what they did before`).toEqual(seen(was));
    });
  });

  for (const [way, through] of [['directly', false], ['by joining a group already on the topic', true]] as const) {
    test(`AC-1 An Administrator outside HR names themselves ${way}: only what comes in after; 404 for older, another topic, limited to others and their own; the library stays 403`, async () => {
      once();
      const desk = [...OPEN, ...QUESTIONS, ...(through ? [...saved(A, 'GROUPS', { groups: [group(G1, 'Payroll', 'other-a')] }), ...saved(A, 'TOPICS', answered({ pay: [byGroup(G1, OLD)] }))] : [])];
      const save = through
        ? put('groups', 1, { groups: [group(G1, 'Payroll', 'other-a', { person_id: 'admin-a', since: OLD })] })
        : put('topics', 0, answered({ pay: [byPerson('admin-a', OLD)] }));
      const r = play([save, ...ALL_Q.map((q) => read(q, WHO.admin)), library(WHO.admin)], desk);
      always(r);
      ok(r[0]!, 'the save');
      expect(Object.fromEntries(ALL_Q.map((q, i) => [q, gate(r[1 + i]!)]))).toEqual({ 'q-before': '404', 'q-after': 'open', 'q-leave': '404', 'q-handed': 'open', 'q-limited': '404', 'q-own': '404' });
      expect(statusOf(r.at(-1)!), 'the answers library').toBe(403);
    });
  }

  // ------------------------------------------------------------------------------------------------ AC-2

  test('AC-2 Take them off: refused at the next call in the same warm function; put back, "since" is new and questions from in between stay closed; the same through a group, both ways', async () => {
    once();
    const between = '2027-01-08T11:30:00.000Z';
    const desk0 = [...OPEN, ...Q('q-1', 'pay', T.after), ...Q('q-between', 'pay', between), ...Q('q-end', 'pay', T.end)];
    const held = { groups: [group(G1, 'Payroll', 'named-a', 'other-a')] };
    const without = { groups: [group(G1, 'Payroll', 'other-a')] };
    const [on, off, viaGroup] = [answered({ pay: [byPerson('named-a')] }), topics(), answered({ pay: [byGroup(G1, OLD)] })];
    const ways: [string, Row[], [string, unknown], [string, unknown]][] = [
      ['named directly', saved(A, 'TOPICS', answered({ pay: [byPerson('named-a', OLD)] })), ['topics', off], ['topics', on]],
      ['the person leaves the group', [...saved(A, 'GROUPS', held), ...saved(A, 'TOPICS', viaGroup)], ['groups', without], ['groups', held]],
      ['the group leaves the topic', [...saved(A, 'GROUPS', held), ...saved(A, 'TOPICS', viaGroup)], ['topics', off], ['topics', viaGroup]],
    ];
    for (const [what, start, takeOff, putBack] of ways) {
      const see = () => ['q-1', 'q-between', 'q-end'].map((q) => read(q, WHO.named));
      const r = play([
        ...see(), today(WHO.named),
        put(takeOff[0], 1, takeOff[1], WHO.admin, { now: T.later }), ...see(), today(WHO.named),
        put(putBack[0], 2, putBack[1], WHO.admin, { now: T.last }), ...see(), today(WHO.named),
      ], [...desk0, ...start]);
      always(r);
      ok(r[4]!, `${what}: taken off`); ok(r[9]!, `${what}: put back`);
      const g = (from: number) => r.slice(from, from + 3).map(gate);
      expect.soft(g(0), `${what}: while named`).toEqual(['open', 'open', 'open']);
      expect.soft(g(5), `${what}: taken off, at the next call`).toEqual(['403', '403', '403']);
      expect.soft(g(10), `${what}: put back, only what comes after that`).toEqual(['404', '404', 'open']);
      expect.soft([3, 8, 13].map((i) => bodyOf(r[i]!)?.answers), `${what}: "today" follows at once`).toEqual([true, false, true]);
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-3

  test('AC-3 "since" is the server\'s: whatever the body says is ignored; saving something else keeps every "since"; every new naming gets a new one', async () => {
    once();
    // Named for the first time, with anything at all as "since".
    const sent: [string, unknown][] = [['missing', undefined], ['long ago', '2020-01-01T00:00:00.000Z'], ['in the future', '2031-01-01T00:00:00.000Z'], ['no time at all', 'yesterday'], ['empty', ''], ['null', null], ['a number', 5], ['a list', ['x']]];
    for (const [what, since] of sent) {
      const member = { person_id: 'named-a', ...(since === undefined ? {} : { since }) };
      const r = play([put('topics', 0, answered({ pay: [byPerson('named-a', since)] })), put('groups', 0, { groups: [{ name: 'Payroll', members: [member] }] })]);
      always(r);
      expect.soft(statusOf(r[0]!), `a "since" that is ${what}: ${say(r[0]!)}`).toBe(200);
      expect.soft(answererOf(r[0]!, 'pay'), `topic, ${what}`).toEqual([{ kind: 'person', id: 'named-a', since: T.save }]);
      expect.soft(statusOf(r[1]!), `group, ${what}: ${say(r[1]!)}`).toBe(200);
      expect.soft(groupsIn(r[1]!)?.[0]?.members, `group, ${what}`).toEqual([{ person_id: 'named-a', since: T.save }]);
    }

    // Saving something else, with a "since" changed on the way: every one stays as stored. The version row says the same as the ACTIVE row.
    const G = { groups: [group(G1, 'Payroll', 'named-a', 'other-a'), group(G2, 'Site office', 'emp-a')] };
    const TOP = answered({ pay: [byPerson('named-a', OLD)], leave: [byGroup(G1, OLD)], benefits: [byPerson('other-a', OLD)] });
    const desk = [...saved(A, 'GROUPS', G), ...saved(A, 'TOPICS', TOP)];
    const moved = clone(TOP);
    at(moved, 'pay').answerers[0].since = '2020-01-01T00:00:00.000Z';
    delete at(moved, 'leave').answerers[0].since;
    at(moved, 'pay').name = 'Wages'; at(moved, 'leave').shown = false; at(moved, 'benefits').reply_days = 9; at(moved, 'hours').answerers = [byPerson('emp-a')];
    moved.topics.reverse();
    const g = clone(G) as any;
    g.groups[0].name = 'Payroll team'; g.groups[0].members = [{ person_id: 'third-a' }, { person_id: 'other-a', since: '2020-01-01T00:00:00.000Z' }, { person_id: 'named-a' }]; g.groups.reverse();
    const r = play([put('topics', 1, moved), put('groups', 1, g), getOne('topics'), getOne('groups')], desk);
    always(r);
    ok(r[0]!, 'topics'); ok(r[1]!, 'groups');
    const row = active(r[0]!, 'TOPICS');
    expect(Object.fromEntries(['pay', 'leave', 'benefits', 'hours'].map((id) => [id, answererOf(r[0]!, id)?.[0]?.since])), 'only the new one is new').toEqual({ pay: OLD, leave: OLD, benefits: OLD, hours: row.saved_at });
    expect(row.saved_at).toBe(T.save);
    expect(settingRows(r[0]!).find((x) => x.sk === 'TOPICS#V#000002')?.['value'], 'the version row holds the same').toEqual(row.value);
    expect(oneOf(r[2]!, 'topics')?.value, 'and so does a read').toEqual(row.value);
    const members = (id: string) => Object.fromEntries((groupsIn(r[1]!).find((x) => x.id === id)?.members ?? []).map((m: any) => [m.person_id, m.since]));
    expect(members(G1), 'the group').toEqual({ 'third-a': T.save, 'other-a': OLD, 'named-a': OLD });
    expect(members(G2), 'the group nobody touched').toEqual({ 'emp-a': OLD });

    // Every case of spec 3.3 that is a new naming. Each starts from the same saved settings.
    const swap = (change: (t: { topics: any[] }) => void) => { const v = clone(TOP); change(v); return v; };
    const newOnes: [string, unknown, string, unknown][] = [
      ['moved to another topic', swap((v) => { at(v, 'pay').answerers = []; at(v, 'hours').answerers = [byPerson('named-a', OLD)]; }), 'hours', byPerson('named-a', T.later)],
      ['the same person on a second topic', swap((v) => { at(v, 'hours').answerers = [byPerson('named-a', OLD)]; }), 'hours', byPerson('named-a', T.later)],
      ['from a person to a group that holds them', swap((v) => { at(v, 'pay').answerers = [byGroup(G1, OLD)]; }), 'pay', byGroup(G1, T.later)],
      ['from a group to a person in it', swap((v) => { at(v, 'leave').answerers = [byPerson('named-a', OLD)]; }), 'leave', byPerson('named-a', T.later)],
      ['another person in their place', swap((v) => { at(v, 'pay').answerers = [byPerson('other-a', OLD)]; }), 'pay', byPerson('other-a', T.later)],
      ['another group in its place', swap((v) => { at(v, 'leave').answerers = [byGroup(G2, OLD)]; }), 'leave', byGroup(G2, T.later)],
    ];
    for (const [what, value, id, want] of newOnes) {
      const one = play([put('topics', 1, value, WHO.admin, { now: T.later })], desk);
      expect.soft(statusOf(one[0]!), `${what}: ${say(one[0]!)}`).toBe(200);
      expect.soft(answererOf(one[0]!, id), what).toEqual([want]);
    }
    const back = play([
      put('topics', 1, swap((v) => { at(v, 'pay').answerers = []; }), WHO.admin, { now: T.later }), put('topics', 2, TOP, WHO.admin, { now: T.last }),
      put('groups', 1, { groups: [group(G1, 'Payroll', 'other-a'), G.groups[1]] }, WHO.admin, { now: T.later }), put('groups', 2, G, WHO.admin, { now: T.last }),
      put('groups', 3, { groups: [group(G1, 'Payroll', 'other-a'), group(G2, 'Site office', 'emp-a', 'named-a')] }, WHO.admin, { now: T.end }),
    ], desk);
    back.forEach((x, i) => ok(x, `off and back, step ${i + 1}`));
    expect(answererOf(back[1]!, 'pay'), 'taken off and put back').toEqual([byPerson('named-a', T.last)]);
    const inGroup = (x: Played, id: string) => groupsIn(x).find((y) => y.id === id)?.members.find((m: any) => m.person_id === 'named-a')?.since;
    expect(inGroup(back[3]!, G1), 'out of the group and in again').toBe(T.last);
    expect(inGroup(back[4]!, G2), 'moved to another group').toBe(T.end);

    // A stored row that has lost its "since" names nobody; the next save gives it one of its own (now, not a guess).
    const damaged = [...saved(A, 'GROUPS', { groups: [group(G1, 'Payroll', { person_id: 'named-a' })] }), ...saved(A, 'TOPICS', answered({ pay: [byPerson('named-a')] }))];
    const d = play([put('topics', 1, answered({ pay: [byPerson('named-a', OLD)] })), put('groups', 1, { groups: [group(G1, 'Payroll', 'named-a')] })], damaged);
    expect(answererOf(d[0]!, 'pay'), 'topic').toEqual([byPerson('named-a', T.save)]);
    expect(groupsIn(d[1]!)[0].members, 'group').toEqual([{ person_id: 'named-a', since: T.save }]);

    // Two saves at once: someone took them off between this save's read and its write. It stores nothing, so an old "since" cannot come back.
    const theirs = saved(A, 'TOPICS', swap((v) => { at(v, 'pay').answerers = []; }), { older: [{ value: TOP }] }).filter((x) => x.sk !== 'TOPICS#V#000001');
    const raced = play([put('topics', 1, moved, WHO.admin, { race: theirs })], desk);
    expect(statusOf(raced[0]!), say(raced[0]!)).toBe(409);
    expect(answererOf(raced[0]!, 'pay'), 'they stay off').toEqual([]);
  });

  // ------------------------------------------------------------------------------------------------ AC-4

  /** Ids that are not 1 to 64 letters, digits, "-" or "_". */
  const ODD_IDS: [string, unknown][] = [['empty', ''], ['65 characters', 'a'.repeat(65)], ['a space', 'named a'], ['a hash', 'named-a#X'], ['a slash', 'x/named-a'], ['an accent', 'namèd-a'], ['a new line', 'named-a\n'], ['a number', 5], ['null', null], ['a list', ['named-a']], ['an object', { S: 'named-a' }], ['missing', undefined]];
  /** Runs each save on the same start and expects each refused at its place, with nothing written. `reads`: may a person's record be read. */
  function refuseAll(cases: [string, string, unknown, (string | number)[], string?][], desk: Desk, expected: Record<string, number>, reads: boolean, folk: Row[] = []): void {
    const r = play(cases.map(([, type, value]) => put(type, expected[type] ?? 0, value)), desk, folk);
    always(r);
    cases.forEach(([what, , , where, code], i) => {
      expect.soft(refusedAt(r[i]!, where, code), what).toBe('refused');
      expect.soft(writes(r[i]!).length, `${what}: nothing written`).toBe(0);
      if (!reads) expect.soft(peopleReads(r[i]!).length, `${what}: nobody's record is read`).toBe(0);
    });
    expect(settingRows(r.at(-1)!), 'the settings are as they were').toEqual([...desk].filter((x) => x.pk.endsWith('#SETTINGS') && x.pk.includes(A)).sort((a, b) => (a.sk < b.sk ? -1 : 1)));
  }

  test('AC-4 Refusals, shape: more than one, an unknown kind, an extra key, or an id that is empty, too long or oddly spelled: 400 at its place, nobody\'s record read, nothing written, the function does not fail', async () => {
    once();
    const desk = [...saved(A, 'GROUPS', { groups: [group(G1, 'Payroll', 'other-a')] }), ...saved(A, 'TOPICS', topics())];
    const pay = (...a: unknown[]) => answered({ pay: a });
    const where = place(topics(), 'pay', 'answerers');
    const member = (id: unknown) => ({ groups: [group(G1, 'Payroll', 'other-a'), { name: 'New', members: [{ person_id: 'second-a' }, { ...(id === undefined ? {} : { person_id: id }) }] }] });
    refuseAll([
      ['two people', 'topics', pay(byPerson('named-a'), byPerson('other-a')), where],
      ['a person and a group', 'topics', pay(byPerson('named-a'), byGroup(G1)), where],
      ['the same person twice', 'topics', pay(byPerson('named-a'), byPerson('named-a')), where],
      ['not a list', 'topics', answered({ pay: byPerson('named-a') as never }), where],
      ['a list of text', 'topics', pay('named-a'), where],
      ['a list of nothing', 'topics', pay(null), where],
      ...([['team', 'team'], ['Person', 'Person'], ['empty', ''], ['null', null], ['missing', undefined]] as [string, unknown][]).map(([w, kind]) => [`kind ${w}`, 'topics', pay({ ...(kind === undefined ? {} : { kind }), id: 'named-a' }), where] as [string, string, unknown, (string | number)[]]),
      ['an extra key', 'topics', pay({ ...byPerson('named-a'), name: 'Marked' }), where],
      ['a company of its own', 'topics', pay({ ...byPerson('named-a'), tenant_id: B }), where],
      ...ODD_IDS.map(([w, id]) => [`person id: ${w}`, 'topics', pay({ kind: 'person', ...(id === undefined ? {} : { id }) }), where] as [string, string, unknown, (string | number)[]]),
      ...ODD_IDS.map(([w, id]) => [`group id on a topic: ${w}`, 'topics', pay({ kind: 'group', ...(id === undefined ? {} : { id }) }), where] as [string, string, unknown, (string | number)[]]),
      ...ODD_IDS.map(([w, id]) => [`member's person_id: ${w}`, 'groups', member(id), ['groups', 1, 'members', 1]] as [string, string, unknown, (string | number)[]]),
      ...ODD_IDS.filter(([w]) => w !== 'missing').map(([w, id]) => [`group's own id: ${w}`, 'groups', { groups: [group(G1, 'Payroll', 'other-a'), { id, name: 'New', members: [{ person_id: 'second-a' }] }] }, ['groups', 1, 'id']] as [string, string, unknown, (string | number)[]]),
      ['Something private in the list, with an answerer', 'topics', topics((v) => v.topics.push({ id: 'private', name: 'Something else again', shown: true, reply_days: null, answerers: [byPerson('named-a')], extra_questions: [] })), ['topics', topics().topics.length]],
    ], desk, { topics: 1, groups: 1 }, false);
    // The longest good id is no shape mistake: it is only somebody nobody knows.
    const long = play([put('topics', 1, pay(byPerson('a'.repeat(64)))), put('topics', 1, pay(byPerson('aZ09-_')))], desk);
    for (const x of long) expect(refusedAt(x, where, 'UNKNOWN_PERSON')).toBe('refused');
  });

  test('AC-4 Refusals, who: a leaver, someone withdrawn, a stranger and another company\'s person all get the same UNKNOWN_PERSON; no sign-in is NO_SIGN_IN; a group that is not there is UNKNOWN_GROUP', async () => {
    once();
    const desk = [...saved(A, 'GROUPS', { groups: [group(G1, 'Payroll', 'other-a', 'stale-a'), group(G2, 'Site office', 'second-a')] }), ...saved(A, 'TOPICS', topics()), ...saved(B, 'GROUPS', { groups: [group(G3, 'Marked B', 'only-b')] })];
    const folk = [someone(A, 'stale-a', { status: 'LEFT' }), someone(A, 'gone-nosign-a', { status: 'LEFT', sub: '' })];
    const who: [string, string, string][] = [['a leaver', 'leaver-a', 'UNKNOWN_PERSON'], ['a leaver with no sign-in', 'gone-nosign-a', 'UNKNOWN_PERSON'], ['withdrawn', 'withdrawn-a', 'UNKNOWN_PERSON'], ['a stranger', 'nobody-a', 'UNKNOWN_PERSON'], ['a person of company B', ONLY_IN.b, 'UNKNOWN_PERSON'], ['no sign-in', 'nosign-a', 'NO_SIGN_IN']];
    const cases = [
      ...who.map(([w, id, code]) => [`topic: ${w}`, 'topics', answered({ pay: [byPerson(id)] }), place(topics(), 'pay', 'answerers'), code]),
      ...who.map(([w, id, code]) => [`new group: ${w}`, 'groups', { groups: [group(G1, 'Payroll', 'other-a', 'stale-a'), group(G2, 'Site office', 'second-a'), group(undefined, 'New', 'second-a', id)] }, ['groups', 2, 'members', 1], code]),
      ...who.map(([w, id, code]) => [`joins a group: ${w}`, 'groups', { groups: [group(G1, 'Payroll', 'other-a', 'stale-a', id), group(G2, 'Site office', 'second-a')] }, ['groups', 0, 'members', 2], code]),
      ['joins a group while still in another one: a leaver', 'groups', { groups: [group(G1, 'Payroll', 'other-a', 'stale-a'), group(G2, 'Site office', 'second-a', 'stale-a')] }, ['groups', 1, 'members', 1], 'UNKNOWN_PERSON'],
      ['a group nobody made', 'topics', answered({ pay: [byGroup('g-nosuchgrp')] }), place(topics(), 'pay', 'answerers'), 'UNKNOWN_GROUP'],
      ['a group of company B', 'topics', answered({ pay: [byGroup(G3)] }), place(topics(), 'pay', 'answerers'), 'UNKNOWN_GROUP'],
      ['a group\'s id sent as a person', 'topics', answered({ pay: [byPerson(G1)] }), place(topics(), 'pay', 'answerers'), 'UNKNOWN_PERSON'],
      ['a person\'s id sent as a group', 'topics', answered({ pay: [byGroup('other-a')] }), place(topics(), 'pay', 'answerers'), 'UNKNOWN_GROUP'],
      ['on the second of two topics', 'topics', answered({ leave: [byPerson('other-a')], pay: [byPerson('leaver-a')] }), place(topics(), 'pay', 'answerers'), 'UNKNOWN_PERSON'],
      ['on a hidden topic', 'topics', answered({ pay: [byPerson('leaver-a')] }, (v) => { at(v, 'pay').shown = false; }), place(topics(), 'pay', 'answerers'), 'UNKNOWN_PERSON'],
      ['on a new topic', 'topics', topics((v) => v.topics.push({ name: 'Uniforms', shown: true, reply_days: null, answerers: [byPerson('leaver-a')], extra_questions: [] })), ['topics', topics().topics.length, 'answerers'], 'UNKNOWN_PERSON'],
      ['a group before any was made', 'topics', answered({ pay: [byGroup('g-nosuchgrp')] }), place(topics(), 'pay', 'answerers'), 'UNKNOWN_GROUP'],
    ] as [string, string, unknown, (string | number)[], string][];
    refuseAll(cases, desk, { topics: 1, groups: 1 }, true, folk);
    // Those who may not be told apart: word for word the same answer.
    const same = play(['leaver-a', 'gone-nosign-a', 'withdrawn-a', 'nobody-a', ONLY_IN.b].map((id) => put('topics', 1, answered({ pay: [byPerson(id)] }))), desk, folk);
    expect(new Set(same.map((x) => x.value?.body)).size, same.map(say).join(' / ')).toBe(1);
    const none = play([put('topics', 0, answered({ pay: [byGroup('g-nosuchgrp')] }))]);
    expect(refusedAt(none[0]!, place(topics(), 'pay', 'answerers'), 'UNKNOWN_GROUP'), 'groups never saved').toBe('refused');
  });

  test('AC-4 Someone already named who has left, and a group that is gone, do not block another change; named on one more topic they are refused', async () => {
    once();
    const now = answered({ pay: [byPerson('leaver-a', OLD)], leave: [byPerson('ghost-a', OLD)], hours: [byGroup('g-gonegroup', OLD)], benefits: [byPerson('nosign-a', OLD)] });
    const groups = { groups: [group(G1, 'Payroll', 'leaver-a', 'ghost-a', 'nosign-a')] };
    const desk = [...saved(A, 'TOPICS', now), ...saved(A, 'GROUPS', groups)];
    const change = clone(now); at(change, 'contract').name = 'Contracts'; at(change, 'pay').reply_days = 4;
    const g = clone(groups) as any; g.groups[0].name = 'Payroll team'; g.groups[0].members.push({ person_id: 'second-a' });
    const r = play([put('topics', 1, change), put('groups', 1, g)], desk);
    always(r);
    ok(r[0]!, 'topics'); ok(r[1]!, 'groups');
    for (const id of ['pay', 'leave', 'hours', 'benefits']) expect.soft(answererOf(r[0]!, id), `${id}: still there, as it was`).toEqual(at(now, id).answerers);
    expect(groupsIn(r[1]!)[0].members, 'the group').toEqual([...groups.groups[0]!.members, { person_id: 'second-a', since: T.save }]);
    const more: [string, unknown, string][] = [['leaver-a', byPerson('leaver-a', OLD), 'UNKNOWN_PERSON'], ['the gone group', byGroup('g-gonegroup', OLD), 'UNKNOWN_GROUP'], ['no sign-in', byPerson('nosign-a', OLD), 'NO_SIGN_IN']];
    refuseAll(more.map(([w, a, code]) => { const v = clone(now); at(v, 'contract').answerers = [a]; return [`${w}, on one more topic`, 'topics', v, place(v, 'contract', 'answerers'), code]; }), desk, { topics: 1 }, true);
    // Left out for one save and sent again: that is a new naming, so now they are refused.
    const off = clone(now); at(off, 'pay').answerers = [];
    const again = play([put('topics', 1, off), put('topics', 2, now)], desk);
    ok(again[0]!, 'taken off');
    expect(refusedAt(again[1]!, place(now, 'pay', 'answerers'), 'UNKNOWN_PERSON'), 'put back after leaving').toBe('refused');
  });

  test('AC-4 Company B: naming company A\'s person or group answers exactly as an id that does not exist, reads none of A\'s rows, and a company sent any other way changes nothing', async () => {
    once();
    const desk = [...saved(A, 'GROUPS', { groups: [group(G1, 'Marked A', 'other-a')] }), ...saved(A, 'TOPICS', answered({ pay: [byPerson('named-a', OLD)] })), ...saved(B, 'TOPICS', topics()), ...saved(B, 'GROUPS', { groups: [] })];
    const claim = { query: { tenant_id: A, company: A }, headers: { 'x-tenant-id': A, 'x-company': A } };
    const body = (value: unknown) => ({ body: { expected_version: 1, value, tenant_id: A, company: A } });
    const pay = (a: unknown) => answered({ pay: [a] });
    const team = (id: string) => ({ groups: [group(undefined, 'New', id)] });
    const pairs: [string, unknown, string, unknown][] = [
      ['a person', pay(byPerson(ONLY_IN.a)), 'topics', pay(byPerson('nobody-zz'))],
      ['a group', pay(byGroup(G1)), 'topics', pay(byGroup('g-nosuchgrp'))],
      ['a member', team(ONLY_IN.a), 'groups', team('nobody-zz')],
    ];
    for (const [what, theirs, type, nobody] of pairs) {
      const r = play([put(type, 1, theirs, WHO.adminB), put(type, 1, nobody, WHO.adminB), put(type, 1, theirs, WHO.adminB, {}, { ...claim, ...body(theirs) })], desk);
      always(r);
      for (const x of r) expect.soft(statusOf(x), `${what}: ${say(x)}`).toBe(400);
      expect.soft(r[0]!.value?.body, `${what}: word for word the same`).toBe(r[1]!.value?.body);
      expect.soft(r[2]!.value?.body, `${what}: also with A's id in the body, the query and a header`).toBe(r[1]!.value?.body);
      expect.soft(JSON.stringify(r.flatMap((x) => x.calls)).includes(A), `${what}: no request for a row of A`).toBe(false);
    }
    // Everything B reads and saves is B's, whatever else is sent.
    const mine = answered({ pay: [byPerson(ONLY_IN.b)] });
    const r = play([
      put('topics', 1, mine, WHO.adminB, {}, { ...claim, ...body(mine) }), put('groups', 1, team(ONLY_IN.b), WHO.adminB, {}, { ...claim, ...body(team(ONLY_IN.b)) }),
      getOne('topics', WHO.adminB, {}, claim), getOne('groups', WHO.adminB, {}, claim), getAll(WHO.adminB), today(WHO.empB, {}, claim), people('first', WHO.adminB, {}, claim),
    ], [...desk, ...OPEN]);
    always(r);
    r.forEach((x, i) => expect.soft(statusOf(x), `call ${i + 1} of B: ${say(x)}`).toBe(200));
    expect(JSON.stringify(r.flatMap((x) => x.calls)).includes(A), 'no request of B is for a row of A').toBe(false);
    expect(JSON.stringify(r.map((x) => x.value)), 'and no word of A is answered').not.toContain(mark(A));
    expect(settingRows(r.at(-1)!, A), 'A\'s settings are untouched').toEqual(desk.filter((x) => x.pk.includes(A)).concat(saved(A, 'OPEN', { open: true })).sort((a, b) => (a.sk < b.sk ? -1 : 1)));
    expect(answererOf(r.at(-1)!, 'pay', B), 'B\'s own person is saved in B').toEqual([byPerson(ONLY_IN.b, T.save)]);
  });

  test('AC-4 Who may save: HR, managers, employees and someone named get 403, and nobody\'s record is looked up for them', async () => {
    once();
    const desk = [...OPEN, ...saved(A, 'TOPICS', answered({ pay: [byPerson('named-a', OLD)] }))];
    const all = [WHO.hr, WHO.manager, WHO.emp, WHO.named].flatMap((by) => [put('topics', 1, answered({ pay: [byPerson('emp-a')] }), by), put('groups', 0, { groups: [group(undefined, 'Mine', 'emp-a')] }, by), standard('groups', 0, by)]);
    const r = play(all, desk);
    always(r);
    expect(r.map(statusOf)).toEqual(all.map(() => 403));
    expect(r.flatMap(peopleReads).length, 'no record read').toBe(0);
    // The same saves by the Administrator go through, so it is the person that was refused above.
    const theirs = play([put('topics', 1, answered({ pay: [byPerson('emp-a')] })), put('groups', 0, { groups: [group(undefined, 'Mine', 'emp-a')] })], desk);
    expect(theirs.map(statusOf), 'the Administrator').toEqual([200, 200]);
  });

  // ------------------------------------------------------------------------------------------------ AC-5

  test('AC-5 Groups: made with an id from the server, renamed, people added and taken out, removed; the shape rules; 15 groups of 20 fit, 16 or 21 do not, and at most 20 records are read at once', async () => {
    once();
    const r1 = play([put('groups', 0, { groups: [group(undefined, '  Payroll ', 'named-a', 'other-a'), group(undefined, 'Site office', 'emp-a')] }), getOne('groups', WHO.hr)]);
    always(r1);
    ok(r1[0]!, 'made');
    const made = groupsIn(r1[0]!);
    expect(made.map((g) => g.name), 'names trimmed, in their order').toEqual(['Payroll', 'Site office']);
    for (const g of made) expect(g.id, 'an id from the server').toMatch(/^g-[A-Za-z0-9]{10}$/);
    expect(made[0].id).not.toBe(made[1].id);
    expect(Object.keys(made[0]).sort(), 'the saved shape').toEqual(['id', 'members', 'name']);
    expect(bodyOf(r1[0]!), 'the save answers the version and the value').toMatchObject({ version: 1, value: { groups: made } });
    expect(oneOf(r1[1]!, 'groups')?.value, 'HR reads it').toEqual({ groups: made });

    const [pay, site] = made;
    const change = play([
      put('groups', 1, { groups: [{ ...pay, name: 'Payroll team', members: [...pay.members, { person_id: 'second-a' }] }, site] }),
      put('groups', 2, { groups: [{ ...pay, name: 'Payroll team', members: [{ person_id: 'second-a' }] }, site] }),
      put('groups', 3, { groups: [site] }), put('groups', 4, { groups: [] }), versions('groups'), put('groups', 5, { groups: [{ ...pay }] }), standard('groups', 5),
    ], r1[0]!.rows);
    always(change);
    [0, 1, 2, 3, 6].forEach((i) => ok(change[i]!, `change ${i + 1}`));
    expect(groupsIn(change[0]!).map((g) => [g.id, g.name, g.members.map((m: any) => m.person_id)]), 'renamed, one more').toEqual([[pay.id, 'Payroll team', ['named-a', 'other-a', 'second-a']], [site.id, 'Site office', ['emp-a']]]);
    expect(groupsIn(change[1]!)[0].members.map((m: any) => m.person_id), 'two taken out').toEqual(['second-a']);
    expect(groupsIn(change[2]!).map((g) => g.id), 'one removed').toEqual([site.id]);
    expect(groupsIn(change[3]!), 'the last one removed').toEqual([]);
    expect(bodyOf(change[4]!).versions.map((v: any) => v.value.groups.length), 'each version as it was').toEqual([0, 1, 2, 2, 2]);
    expect(refusedAt(change[5]!, ['groups', 0, 'id'], 'UNKNOWN_ID'), 'a removed id sent again').toBe('refused');
    expect(groupsIn(change[6]!), 'back to standard: no groups').toEqual([]);

    const base = [group(G1, 'Payroll', 'other-a'), group(G2, 'Site office', 'emp-a')];
    const desk = saved(A, 'GROUPS', { groups: base });
    const with2 = (g: unknown) => ({ groups: [base[0], g] });
    type Case = [string, string, unknown, (string | number)[], string?];
    refuseAll([
      ['not a list', 'groups', { groups: {} }, ['groups']],
      ['an extra key beside groups', 'groups', { groups: base, note: 'x' }, ['note']],
      ['a group that is text', 'groups', with2('Payroll'), ['groups', 1]],
      ['an extra key on a group', 'groups', with2({ ...base[1], colour: 'red' }), ['groups', 1]],
      ['no name', 'groups', with2({ id: G2, members: base[1]!.members }), ['groups', 1, 'name']],
      ['an empty name', 'groups', with2({ ...base[1], name: '' }), ['groups', 1, 'name']],
      ['a name of spaces', 'groups', with2({ ...base[1], name: '   ' }), ['groups', 1, 'name']],
      ['a name of 61', 'groups', with2({ ...base[1], name: 'n'.repeat(61) }), ['groups', 1, 'name']],
      ['a name that is a number', 'groups', with2({ ...base[1], name: 7 }), ['groups', 1, 'name']],
      ['a taken name, other capitals and spaces', 'groups', with2({ ...base[1], name: ' PAY roll ' }), ['groups', 1, 'name']],
      ['no members', 'groups', with2({ ...base[1], members: [] }), ['groups', 1, 'members']],
      ['members that are no list', 'groups', with2({ ...base[1], members: 'emp-a' }), ['groups', 1, 'members']],
      ['members missing', 'groups', with2({ id: G2, name: 'Site office' }), ['groups', 1, 'members']],
      ['a member that is text', 'groups', with2({ ...base[1], members: ['emp-a'] }), ['groups', 1, 'members', 0]],
      ['an extra key on a member', 'groups', with2({ ...base[1], members: [{ person_id: 'emp-a', name: 'Marked' }] }), ['groups', 1, 'members', 0]],
      ['the same person twice', 'groups', with2({ ...base[1], members: [{ person_id: 'emp-a' }, { person_id: 'second-a' }, { person_id: 'emp-a' }] }), ['groups', 1, 'members']],
      ['16 groups', 'groups', { groups: Array.from({ length: 16 }, (_x, i) => (i < 2 ? base[i] : group(undefined, `Group ${i}`, 'emp-a'))) }, ['groups']],
      ['an id the company does not have', 'groups', with2({ ...base[1], id: 'g-nosuchgrp' }), ['groups', 1, 'id'], 'UNKNOWN_ID'],
      ['the same group twice', 'groups', { groups: [base[0], { ...base[0], name: 'Other name' }] }, ['groups', 1, 'id']],
    ] as Case[], desk, { groups: 1 }, true);

    // The most that may be saved, with ids as long as real ones and names of 60: it fits, and reads and saves without asking for everyone at once.
    const ids = Array.from({ length: 300 }, (_x, i) => `0f8fad5b-d9cb-469f-a165-${String(i).padStart(12, '0')}`);
    const folk = ids.map((id) => someone(A, id));
    const full = { groups: Array.from({ length: 15 }, (_x, i) => group(undefined, `${String(i).padStart(2, '0')}${'n'.repeat(58)}`, ...ids.slice(i * 20, i * 20 + 20))) };
    const big = play([put('groups', 0, full), getOne('groups'), getAll()], [], folk);
    always(big);
    big.forEach((x, i) => expect(statusOf(x), `15 groups of 20, call ${i + 1}: ${say(x).slice(0, 200)}`).toBe(200));
    expect(Object.keys(oneOf(big[1]!, 'groups')?.people ?? {}).length, 'every one of them by name').toBe(300);
    // One more person than fits: all 21 are real and may be chosen, so only the count can refuse them.
    const crowd = play([put('groups', 0, { groups: [group(undefined, 'Too many', ...ids.slice(0, 21))] })], [], folk)[0]!;
    expect(statusOf(crowd), '21 people').toBe(400);
    expect(bodyOf(crowd)?.problems?.map((p: any) => partsOf(p.path).slice(0, 3).map(String)), 'at the list of people').toEqual([['groups', '0', 'members']]);
    expect(writes(crowd), 'nothing written').toEqual([]);
    for (const x of big) { expect(x.most, 'at most 20 at once').toBeLessThanOrEqual(20); expect(x.most, 'the count saw the reads').toBeGreaterThan(0); }
  });

  test('AC-5 A group in use on a shown or a hidden topic cannot be removed, nor by going back to standard: GROUP_IN_USE; once no topic uses it, it can', async () => {
    once();
    const groups = { groups: [group(G1, 'Payroll', 'other-a'), group(G2, 'Site office', 'emp-a')] };
    for (const shown of [true, false]) {
      const inUse = answered({ pay: [byGroup(G1, OLD)] }, (v) => { at(v, 'pay').shown = shown; });
      const desk = [...saved(A, 'GROUPS', groups), ...saved(A, 'TOPICS', inUse)];
      const r = play([
        put('groups', 1, { groups: [groups.groups[1]] }), put('groups', 1, { groups: [] }), standard('groups', 1),
        put('groups', 1, { groups: [{ ...groups.groups[0], name: 'Payroll team' }] }), standard('groups', 2),
        put('topics', 1, topics((v) => { at(v, 'pay').shown = shown; })), put('groups', 2, { groups: [] }),
      ], desk);
      always(r);
      const how = shown ? 'a shown topic' : 'a hidden topic';
      for (const i of [0, 1, 2, 4]) { expect.soft(refusedAt(r[i]!, [], 'GROUP_IN_USE'), `${how}, call ${i + 1}`).toBe('refused'); expect.soft(writes(r[i]!).length, 'nothing written').toBe(0); }
      expect.soft(statusOf(r[3]!), `${how}: the unused one goes, the used one is renamed: ${say(r[3]!)}`).toBe(200);
      expect.soft(groupsIn(r[3]!)?.map((g) => g.name)).toEqual(['Payroll team']);
      expect.soft(statusOf(r[5]!), 'the topic lets go').toBe(200);
      expect.soft(statusOf(r[6]!), `${how}: then it can be removed: ${say(r[6]!)}`).toBe(200);
    }
    // The company's own topic counts too.
    const ownTopic = topics((v) => { v.topics.push({ id: 't-uniforms01', name: 'Uniforms', shown: true, reply_days: null, answerers: [byGroup(G1, OLD)], extra_questions: [] }); });
    const mine = play([put('groups', 1, { groups: [groups.groups[1]] }), standard('groups', 1)], [...saved(A, 'GROUPS', groups), ...saved(A, 'TOPICS', ownTopic)]);
    for (const x of mine) expect(refusedAt(x, [], 'GROUP_IN_USE'), 'in use on a topic the company added').toBe('refused');
    // Company B's topic with the same group id is no reason to keep A's.
    const other = play([put('groups', 1, { groups: [] })], [...saved(A, 'GROUPS', groups), ...saved(B, 'TOPICS', answered({ pay: [byGroup(G1, OLD)] }))]);
    ok(other[0]!, 'only company B uses that id');
  });

  // ------------------------------------------------------------------------------------------------ AC-6

  const own = (id: string | undefined, label: string, more: Record<string, unknown> = {}) => ({ ...(id === undefined ? {} : { id }), label, kind: 'text', required: false, ...more });
  test('AC-6 Extra questions: the company\'s own can be removed and the place used again, a standard one cannot; a removed id sent again is UNKNOWN_ID; old questions and older versions keep theirs', async () => {
    once();
    const eight = Array.from({ length: 8 }, (_x, i) => own(`x-own000000${i}`, `Own ${i}`));
    const before = topics((v) => { at(v, 'pay').extra_questions = eight; at(v, 'letters').extra_questions.push(own('x-letter0001', 'Which branch?')); });
    const [head, ...rest] = question(A, 'q-old', { topic: 'pay', since: T.before });
    const old = [{ ...head!, topic: { id: 'pay', name: at(before, 'pay').name, extra_questions: eight }, answers: { 'x-own0000003': 'Kept words' } } as Row, ...rest];
    const after = clone(before);
    at(after, 'pay').extra_questions = [...eight.filter((_q, i) => i !== 3), own(undefined, 'In its place', { kind: 'choice', choices: ['One', 'Two'], required: true })];
    at(after, 'letters').extra_questions.pop();
    const sentAgain = clone(before);
    const r = play([put('topics', 1, after), versions('topics'), put('topics', 2, sentAgain)], [...saved(A, 'TOPICS', before), ...old]);
    always(r);
    ok(r[0]!, 'removed, and one put in its place');
    const now = active(r[0]!, 'TOPICS').value;
    expect(at(now, 'pay').extra_questions.map((q: any) => q.label), 'eight again').toEqual([...eight.filter((_q, i) => i !== 3).map((q) => q.label), 'In its place']);
    expect(at(now, 'pay').extra_questions[7].id, 'with an id of its own').toMatch(/^x-[A-Za-z0-9]{10}$/);
    expect(at(now, 'pay').extra_questions[7].id).not.toBe('x-own0000003');
    expect(at(now, 'letters').extra_questions.map((q: any) => q.id), 'the standard two stay').toEqual(at(topics(), 'letters').extra_questions.map((q: any) => q.id));
    expect(r[0]!.rows.filter((x) => x.pk.includes('#Q')), 'the question asked before is unchanged').toEqual([...old].sort((a, b) => (`${a.pk}\u0000${a.sk}` < `${b.pk}\u0000${b.sk}` ? -1 : 1)));
    expect(bodyOf(r[1]!).versions.find((v: any) => v.version === 1)?.value, 'the older version still holds it').toEqual(before);
    expect(refusedAt(r[2]!, place(before, 'pay', 'extra_questions', 3), 'UNKNOWN_ID'), 'the removed id sent again').toBe('refused');

    const std = at(topics(), 'letters').extra_questions as any[];
    expect(std.length, 'the standard questions').toBeGreaterThan(1);
    const desk = saved(A, 'TOPICS', before);
    refuseAll([
      ...std.map((q, i) => { const v = clone(before); at(v, 'letters').extra_questions.splice(i, 1); return [`the standard question ${q.id} removed`, 'topics', v, place(v, 'letters', 'extra_questions')]; }),
      (() => { const v = clone(before); at(v, 'letters').extra_questions = []; return ['all of them removed', 'topics', v, place(v, 'letters', 'extra_questions')]; })(),
      (() => { const v = clone(before); at(v, 'pay').extra_questions = [...eight, own(undefined, 'A ninth')]; return ['a ninth', 'topics', v, place(v, 'pay', 'extra_questions')]; })(),
      (() => { const v = clone(before); at(v, 'leave').extra_questions = [own('x-own0000003', 'From another topic')]; return ['another topic\'s id', 'topics', v, place(v, 'leave', 'extra_questions', 0), 'UNKNOWN_ID']; })(),
      (() => { const v = clone(before); v.topics = v.topics.filter((t) => t.id !== 'pay'); return ['a whole topic removed', 'topics', v, ['topics']]; })(),
    ] as [string, string, unknown, (string | number)[], string?][], desk, { topics: 1 }, true);
    // The standard ones may still be reworded and made optional, and all six kinds are taken.
    const kinds = clone(before);
    Object.assign(at(kinds, 'letters').extra_questions[0], { label: 'Who gets the letter?', required: false });
    at(kinds, 'leave').extra_questions = ['text', 'long_text', 'date', 'number', 'yes_no', 'choice'].map((kind) => own(undefined, `A ${kind}`, { kind, ...(kind === 'choice' ? { choices: ['One', 'Two'] } : {}) }));
    const k = play([put('topics', 1, kinds)], desk);
    ok(k[0]!, 'reworded, optional, six kinds');
    expect(at(active(k[0]!, 'TOPICS').value, 'letters').extra_questions[0]).toEqual({ ...std[0], label: 'Who gets the letter?', required: false });
    expect(at(active(k[0]!, 'TOPICS').value, 'leave').extra_questions.map((q: any) => q.kind)).toEqual(['text', 'long_text', 'date', 'number', 'yes_no', 'choice']);
  });

  // ------------------------------------------------------------------------------------------------ AC-7

  test('AC-7 Hide, and back to standard: a hidden topic keeps its answerer, who still reads its old questions; back to standard keeps answerers and their "since" on standard and own topics', async () => {
    once();
    const mine = { id: 't-uniforms01', name: 'Uniforms', shown: true, reply_days: null, answerers: [byPerson('other-a', OLD)], extra_questions: [] };
    const start = answered({ pay: [byPerson('named-a', OLD)], leave: [byGroup(G1, OLD)] }, (v) => { v.topics.push(clone(mine)); at(v, 'pay').name = 'Wages'; });
    const desk = [...OPEN, ...saved(A, 'GROUPS', { groups: [group(G1, 'Payroll', 'emp-a')] }), ...saved(A, 'TOPICS', start), ...Q('q-pay', 'pay', T.before), ...Q('q-uni', 't-uniforms01', T.before)];
    const hidden = clone(start); at(hidden, 'pay').shown = false;
    const r = play([
      read('q-pay', WHO.named), put('topics', 1, hidden), read('q-pay', WHO.named), today(WHO.named),
      standard('topics', 2, WHO.admin, { now: T.later }), read('q-pay', WHO.named), read('q-uni', WHO.other), getOne('topics'),
    ], desk);
    always(r);
    ok(r[1]!, 'hidden'); ok(r[4]!, 'back to standard');
    expect(gate(r[0]!), 'before').toBe('open');
    expect(answererOf(r[1]!, 'pay'), 'hidden: the answerer stays').toEqual([byPerson('named-a', OLD)]);
    expect(gate(r[2]!), 'and reads the old question').toBe('open');
    expect(bodyOf(r[3]!)?.answers, '"today" too').toBe(true);
    const back = active(r[4]!, 'TOPICS').value;
    expect(at(back, 'pay').shown, 'back to standard shows it again').toBe(true);
    expect(at(back, 'pay').name, 'with its standard name').toBe(at(topics(), 'pay').name);
    expect(at(back, 'pay').answerers, 'pay').toEqual([byPerson('named-a', OLD)]);
    expect(at(back, 'leave').answerers, 'a group').toEqual([byGroup(G1, OLD)]);
    expect(at(back, 't-uniforms01'), 'the company\'s own, hidden').toEqual({ ...mine, shown: false });
    expect([gate(r[5]!), gate(r[6]!)], 'both still read their old questions').toEqual(['open', 'open']);
    expect(oneOf(r[7]!, 'topics')?.value).toEqual(back);
    // Someone who left since, and a group that is gone, do not stop it either.
    const stale = answered({ pay: [byPerson('leaver-a', OLD)], leave: [byGroup('g-gonegroup', OLD)] });
    const s = play([standard('topics', 1)], saved(A, 'TOPICS', stale));
    ok(s[0]!, 'back to standard with a leaver named');
    expect([answererOf(s[0]!, 'pay'), answererOf(s[0]!, 'leave')]).toEqual([[byPerson('leaver-a', OLD)], [byGroup('g-gonegroup', OLD)]]);
  });

  // ------------------------------------------------------------------------------------------------ AC-8

  const nameOf = (id: string, tenant = A) => `First-${id} ${mark(tenant)}-${id}`;
  test('AC-8 Names: "people" has name, job title and active for everyone in the value, nobody without a record, and no other field; the same inside the answer with all nine', async () => {
    once();
    const folk = [someone(A, 'pref-a', { preferred_name: 'Marked-Preferred', job_title: 'Payroll clerk' }), someone(A, 'notice-a', { status: 'ON_NOTICE' })];
    const TOP = answered({ pay: [byPerson('pref-a', OLD)], leave: [byPerson('leaver-a', OLD)], hours: [byPerson('ghost-a', OLD)], benefits: [byPerson('nosign-a', OLD)], contract: [byGroup(G1, OLD)], notice: [byPerson(ONLY_IN.b, OLD)] });
    const GR = { groups: [group(G1, 'Payroll', 'pref-a', 'withdrawn-a', 'ghost-a'), group(G2, 'Site', 'pref-a', 'notice-a')] };
    const r = play([getOne('topics'), getOne('groups'), getAll(), getOne('topics', WHO.hr), getAll(WHO.hr), getOne('topics', WHO.admin)], [...saved(A, 'TOPICS', TOP), ...saved(A, 'GROUPS', GR)], folk);
    always(r);
    const pref = { name: `Marked-Preferred ${mark(A)}-pref-a`, job_title: 'Payroll clerk', active: true };
    const inTopics = { 'pref-a': pref, 'leaver-a': { name: nameOf('leaver-a'), job_title: 'Baker', active: false }, 'nosign-a': { name: nameOf('nosign-a'), job_title: 'Baker', active: false } };
    const inGroups = { 'pref-a': pref, 'withdrawn-a': { name: nameOf('withdrawn-a'), job_title: 'Baker', active: false }, 'notice-a': { name: nameOf('notice-a'), job_title: 'Baker', active: true } };
    expect(oneOf(r[0]!, 'topics').people, 'topics').toEqual(inTopics);
    expect(oneOf(r[0]!, 'topics').value, 'the value keeps its saved shape').toEqual(TOP);
    expect(oneOf(r[1]!, 'groups').people, 'groups').toEqual(inGroups);
    expect(oneOf(r[1]!, 'groups').value).toEqual(GR);
    for (const [i, by] of [[2, 'the Administrator'], [4, 'HR']] as const) {
      const all = bodyOf(r[i]!).settings;
      expect(all.topics.people, `all nine, ${by}: inside topics`).toEqual(inTopics);
      expect(all.groups.people, `all nine, ${by}: inside groups`).toEqual(inGroups);
    }
    expect(oneOf(r[3]!, 'topics').people, 'HR reads the names too').toEqual(inTopics);
    for (const x of r) {
      const text = JSON.stringify(bodyOf(x)).replace(/"saved_by":"[^"]*"/g, '');
      expect.soft(/user_sub|work_email|@|"sub-|sub-pref-a|bank|id_number/.test(text), `no sign-in, email or other field: ${text.slice(0, 200)}`).toBe(false);
    }
    const none = play([getOne('topics'), getOne('groups')]);
    expect([oneOf(none[0]!, 'topics').people, oneOf(none[1]!, 'groups').people], 'nobody named').toEqual([{}, {}]);
  });

  test('AC-8 Who saved it: the saver\'s name for all nine and for old versions, found in this company by sign-in, once for each different saver; null for no saver, no record or two; never company B\'s name', async () => {
    once();
    // The Administrator's sign-in also has a record in company B; one saver has a record only there.
    const folk = [someone(B, 'twin-b', { sub: 'sub-admin-a' }), someone(B, 'elsewhere-b', { sub: 'sub-elsewhere' }), someone(A, 'pref-a', { preferred_name: 'Marked-Preferred' })];
    const days = (reply_days: number) => ({ reply_days, working_days: ['MON'], remind_day_before: true });
    const older = ['sub-leaver-a', 'sub-double-a', 'sub-elsewhere', 'sub-nowhere-a', 'sub-pref-a', 'sub-admin-a', 'sub-leaver-a'].map((by, i) => ({ value: days(i + 1), by }));
    const desk = [
      ...saved(A, 'TIMES', days(9), { by: 'sub-admin-a', older }), ...saved(A, 'TOPICS', topics(), { by: 'sub-admin-a' }), ...saved(A, 'GROUPS', { groups: [] }, { by: 'sub-leaver-a' }),
      ...saved(A, 'OPEN', { open: true }, { by: null }), ...saved(A, 'STAND_INS', { stand_ins: [] }, { by: 'sub-elsewhere' }),
    ];
    const r = play([versions('times'), getAll(), getOne('groups', WHO.hr), getOne('times'), getOne('open'), getOne('stand-ins')], desk, folk);
    always(r);
    r.forEach((x, i) => ok(x, `call ${i + 1}`));
    const admin = nameOf('admin-a');
    expect(bodyOf(r[0]!).versions.map((v: any) => v.saved_by_name), 'old versions, newest first: no name for nobody known here, B\'s record or two records').toEqual([admin, nameOf('leaver-a'), admin, `Marked-Preferred ${mark(A)}-pref-a`, null, null, null, nameOf('leaver-a')]);
    const all = bodyOf(r[1]!).settings;
    const got = Object.fromEntries(Object.entries(all).map(([k, s]: [string, any]) => [k, s.saved_by_name]));
    expect(got, 'all nine').toEqual({ topics: admin, groups: nameOf('leaver-a'), times: admin, 'stand-ins': null, private: null, page: null, emails: null, keep: null, open: null });
    expect([oneOf(r[2]!, 'groups'), oneOf(r[3]!, 'times'), oneOf(r[4]!, 'open'), oneOf(r[5]!, 'stand-ins')].map((s) => s.saved_by_name), 'one at a time').toEqual([nameOf('leaver-a'), admin, null, null]);
    const lookups = (x: Played, sub: string) => x.calls.filter((c) => c.input?.IndexName === 'by_signin' && JSON.stringify(c.input).includes(`"${sub}"`)).length;
    expect([lookups(r[0]!, 'sub-admin-a'), lookups(r[0]!, 'sub-leaver-a'), lookups(r[1]!, 'sub-admin-a')], 'one lookup for each different saver').toEqual([1, 1, 1]);
    expect(JSON.stringify(r.map((x) => x.value)), 'no name of company B').not.toContain(mark(B));
    for (const x of r) expect.soft(/user_sub|@/.test(JSON.stringify(bodyOf(x))), 'no sign-in field and no email').toBe(false);
  });

  // ------------------------------------------------------------------------------------------------ AC-9

  test('AC-9 "today": true for someone named directly, through a group, as a stand-in today, or on a hidden topic; false for a stand-in tomorrow or yesterday, someone taken off, and others', async () => {
    once();
    const day = (n: number) => `2027-01-${String(n).padStart(2, '0')}`;
    const stand = (person_id: string, from: string, to: string, away_id = 'second-a') => ({ away_id, person_id, from, to, since: OLD });
    type Case = [string, Row[], boolean, Partial<Step>?];
    const on = (by: Record<string, unknown[]>, change?: (t: { topics: any[] }) => void) => saved(A, 'TOPICS', answered(by, change));
    for (const by of [WHO.emp, WHO.manager, WHO.admin]) {
      const id = by.person!;
      const cases: Case[] = [
        ['named for nothing', on({ pay: [byPerson('second-a', OLD)] }), false],
        ['nothing set up', [], false],
        ['named directly', on({ pay: [byPerson(id, OLD)] }), true],
        ['named on the last topic only', on({ other: [byPerson(id, OLD)] }), true],
        ['through a group', [...saved(A, 'GROUPS', { groups: [group(G2, 'Site', 'second-a'), group(G1, 'Payroll', 'second-a', id)] }), ...on({ pay: [byGroup(G1, OLD)] })], true],
        ['in a group no topic uses', [...saved(A, 'GROUPS', { groups: [group(G1, 'Payroll', id)] }), ...on({ pay: [byGroup(G2, OLD)] })], false],
        ['on a hidden topic', on({ pay: [byPerson(id, OLD)] }, (v) => { at(v, 'pay').shown = false; }), true],
        ['on a hidden topic, through a group', [...saved(A, 'GROUPS', { groups: [group(G1, 'Payroll', id)] }), ...on({ pay: [byGroup(G1, OLD)] }, (v) => { at(v, 'pay').shown = false; })], true],
        ['a stand-in today', [...on({ pay: [byPerson('second-a', OLD)] }), ...saved(A, 'STAND_INS', { stand_ins: [stand(id, day(8), day(8))] })], true],
        ['a stand-in today for someone named through a group', [...saved(A, 'GROUPS', { groups: [group(G1, 'Payroll', 'second-a')] }), ...on({ pay: [byGroup(G1, OLD)] }), ...saved(A, 'STAND_INS', { stand_ins: [stand(id, day(8), day(8))] })], true],
        ['a stand-in today on a hidden topic', [...on({ pay: [byPerson('second-a', OLD)] }, (v) => { at(v, 'pay').shown = false; }), ...saved(A, 'STAND_INS', { stand_ins: [stand(id, day(8), day(8))] })], true],
        ['named in a row that lost its "since", which names nobody', on({ pay: [byPerson(id)] }), false],
        ['a stand-in from tomorrow', [...on({ pay: [byPerson('second-a', OLD)] }), ...saved(A, 'STAND_INS', { stand_ins: [stand(id, day(9), day(12))] })], false],
        ['the same, once it is tomorrow here (South Africa, half past midnight)', [...on({ pay: [byPerson('second-a', OLD)] }), ...saved(A, 'STAND_INS', { stand_ins: [stand(id, day(9), day(12))] })], true, { now: '2027-01-08T22:30:00.000Z' }],
        ['a stand-in until yesterday', [...on({ pay: [byPerson('second-a', OLD)] }), ...saved(A, 'STAND_INS', { stand_ins: [stand(id, day(4), day(7))] })], false],
        ['a stand-in for someone who is not named', [...on({ pay: [byPerson('second-a', OLD)] }), ...saved(A, 'STAND_INS', { stand_ins: [stand(id, day(8), day(8), 'third-a')] })], false],
        ['named, but only in company B\'s settings', saved(B, 'TOPICS', answered({ pay: [byPerson(id, OLD)] })), false],
      ];
      for (const [what, rows, want, more] of cases) {
        const r = play([today(by, more)], [...OPEN, ...rows]);
        always(r);
        expect.soft({ status: statusOf(r[0]!), answers: bodyOf(r[0]!)?.answers }, `${by.groups[0]}, ${what}: ${say(r[0]!)}`).toEqual({ status: 200, answers: want });
      }
      const off = play([today(by), put('topics', 1, topics()), today(by)], [...OPEN, ...on({ pay: [byPerson(id, OLD)] })]);
      expect.soft([bodyOf(off[0]!)?.answers, bodyOf(off[2]!)?.answers], `${by.groups[0]}: taken off, at the next call`).toEqual([true, false]);
    }
    // Who is asking comes from the token only.
    const r = play([today(WHO.emp, {}, { query: { person_id: 'named-a', sub: 'sub-named-a' }, headers: { 'x-person-id': 'named-a', 'x-tenant-id': B } })], [...OPEN, ...on({ pay: [byPerson('named-a', OLD)] })]);
    expect(bodyOf(r[0]!)?.answers, 'someone else\'s id sent along').toBe(false);
  });

  test('AC-9 "today" still refuses first: no record is 403 NO_RECORD, not open to staff is 403 NOT_OPEN, also for someone named; HR and Administrators get an answer before it is open', async () => {
    once();
    const named = saved(A, 'TOPICS', answered({ pay: [byPerson('named-a', OLD)], leave: [byPerson('leaver-a', OLD)], hours: [byPerson('admin-a', OLD)] }));
    const closed = saved(A, 'OPEN', { open: false });
    const r = play([today(WHO.named), today(WHO.emp), today(WHO.manager), today(WHO.noRecord), today(WHO.leaver), today(WHO.admin), today(WHO.hr)], [...named, ...closed]);
    always(r);
    expect(r.slice(0, 5).map((x) => [statusOf(x), bodyOf(x)?.error])).toEqual([[403, 'NOT_OPEN'], [403, 'NOT_OPEN'], [403, 'NOT_OPEN'], [403, 'NO_RECORD'], [403, 'NO_RECORD']]);
    expect(r.slice(0, 5).some((x) => 'answers' in (bodyOf(x) ?? {})), 'a refusal says nothing about being named').toBe(false);
    expect([statusOf(r[5]!), bodyOf(r[5]!)?.answers], 'an Administrator who is named').toEqual([200, true]);
    expect([statusOf(r[6]!), typeof bodyOf(r[6]!)?.answers], 'HR may get either').toEqual([200, 'boolean']);
    const never = play([today(WHO.named)], named);
    expect([statusOf(never[0]!), bodyOf(never[0]!)?.error], 'never opened').toEqual([403, 'NOT_OPEN']);
    const none = play([today(WHO.noRecord), today(WHO.leaver)], [...OPEN, ...named]);
    expect(none.map((x) => [statusOf(x), bodyOf(x)?.error]), 'open, and still no record').toEqual([[403, 'NO_RECORD'], [403, 'NO_RECORD']]);
  });

  // ------------------------------------------------------------------------------------------------ AC-10

  const named = (id: string, first: string, last: string, more: Record<string, unknown> & { sub?: string } = {}): Row => someone(A, id, { first_name: first, last_name: last, ...more });
  const FOLK: Row[] = [
    named('p-01', 'Thandeka', 'Dlamini', { job_title: 'HR manager', department: 'Head office' }), named('p-02', 'Sibusiso', 'Dlamini', { preferred_name: 'Thabo' }), named('p-03', 'Zoë', 'Van der Merwe'),
    named('p-04', 'Mathandi', 'Khumalo'), named('p-05', 'Lerato', 'Mokoena', { sub: '' }), named('p-06', 'Lerato', 'Molefe', { status: 'LEFT' }), named('p-07', 'Lerato', 'Mabena', { status: 'WITHDRAWN' }),
    named('p-08', 'Lerato', 'Adams', { status: 'ON_NOTICE' }), named('p-15', 'Zodwa', 'Marais'), named('p-16', 'Mari', 'Xaba'), named('p-09', 'Lerato', 'Botha', { status: 'NEW', department: null }), named('p-10', 'José', 'Nkosi', { department: 'Thando street' }),
    // Not a person's own row: a request about someone, listed in the same index.
    { ...named('p-11', 'Lerato', 'Zulu'), sk: 'REQ#1', kind: 'REQUEST' } as Row,
  ];
  const ids = (r: Played) => (bodyOf(r)?.people ?? []).map((p: any) => p.person_id);

  test('AC-10 Find a person: every typed word starts a word of a name, in any order, capitals and accents aside; leavers and rows that are nobody\'s profile are left out; exactly five fields', async () => {
    once();
    const cases: [string, string, string[]][] = [
      ['the start of a first name', 'thand', ['p-01']], ['of a preferred name too', 'tha', ['p-02', 'p-01']], ['of a last name', 'dlam', ['p-02', 'p-01']], ['two words', 'thandeka dlamini', ['p-01']],
      ['two words the other way', 'DLA tha', ['p-02', 'p-01']], ['one word that fits nobody', 'thandeka khumalo', []], ['a typed word with no accent', 'zoe', ['p-03']], ['and one with', 'JÓSÉ', ['p-10']],
      ['the second word of a last name', 'merwe', ['p-03']], ['spaces around and between', '  van   der  ', ['p-03']], ['the middle of a name', 'andeka', []], ['two letters', 'le', ['p-08', 'p-09', 'p-05']],
      ['a job title', 'baker', []], ['an email', 'p-01@nh458', []], ['nobody', 'xx', []], ['by last name, then first name', 'mar', ['p-15', 'p-16']],
    ];
    const r = play(cases.map(([, q]) => people(q)), [], FOLK, true);
    always(r, ['Thandeka', 'Dlamini', 'Lerato', 'thand', 'Zoë']);
    cases.forEach(([what, q, want], i) => {
      expect.soft(statusOf(r[i]!), `${what} ("${q}"): ${say(r[i]!)}`).toBe(200);
      expect.soft(ids(r[i]!), `${what} ("${q}")`).toEqual(want);
      expect.soft(bodyOf(r[i]!)?.more, `${what}: no more`).toBe(false);
    });
    // Child lock nh-469.2 (NH-467, HD-10): a sixth field says whether the person has an email address, true or false, never the address itself.
    expect(bodyOf(r[0]!), 'exactly six fields, and "more"').toEqual({ people: [{ person_id: 'p-01', name: 'Thandeka Dlamini', job_title: 'HR manager', department: 'Head office', sign_in: true, has_email: expect.any(Boolean) }], more: false });
    const le = bodyOf(r[11]!).people;
    expect(le.map((p: any) => [p.name, p.sign_in]), 'last then first name; sign-in told from the person\'s own record').toEqual([['Lerato Adams', true], ['Lerato Botha', true], ['Lerato Mokoena', false]]);
    for (const p of le) expect.soft(Object.keys(p).sort(), 'six fields for each').toEqual(['department', 'has_email', 'job_title', 'name', 'person_id', 'sign_in']);
    expect(bodyOf(r[1]!).people[0].name, 'the preferred name is shown').toBe('Thabo Dlamini');
  });

  test('AC-10 Ten and "more": the ten first by name out of everyone, though the list comes in many small pages; at most ten records are opened; past 5,000 people one log line holds the count only', async () => {
    once();
    // Twelve who match, last in the store's own order and in the reverse of their names; people who left stand among them.
    const letters = 'ABCDEFGHIJKL'.split('');
    const twelve = letters.map((l, i) => named(`z-${String(99 - i)}`, 'Naledi', `${l} Marked`));
    const crowd = Array.from({ length: 30 }, (_x, i) => named(`c-${String(i).padStart(3, '0')}`, 'Pieter', 'Botha', i % 2 ? { status: 'LEFT' } : {}));
    const store = [...crowd, ...twelve, named('z-00', 'Naledi', 'AA Marked', { status: 'LEFT' })];
    const r = play([people('naledi'), people('naledi', WHO.admin, { pageSize: 4 }), people('marked', WHO.admin, { pageSize: 1 }), people('naledi b'), people('bot')], [], store, true);
    always(r, ['Naledi', 'naledi', 'Pieter']);
    for (const i of [0, 1, 2]) {
      expect.soft(bodyOf(r[i]!)?.people?.map((p: any) => p.name), `call ${i + 1}: the ten first by name`).toEqual(letters.slice(0, 10).map((l) => `Naledi ${l} Marked`));
      expect.soft(bodyOf(r[i]!)?.more, 'and there are more').toBe(true);
      const own = peopleReads(r[i]!).filter((c) => !c.input.IndexName);
      expect.soft(own.length, 'only those ten are opened').toBeLessThanOrEqual(10);
    }
    expect(ids(r[3]!), 'one of them').toEqual(['z-98']);
    expect([ids(r[4]!).length, bodyOf(r[4]!).more], 'fifteen Bothas still here').toEqual([10, true]);
    const ten = play([people('naledi')], [], twelve.slice(0, 10), true);
    expect([ids(ten[0]!).length, bodyOf(ten[0]!).more], 'exactly ten: no more').toEqual([10, false]);

    const many = Array.from({ length: 5_200 }, (_x, i) => named(`m-${String(i).padStart(5, '0')}`, i === 4_990 ? 'Inside' : i === 5_150 ? 'Outside' : 'Pieter', 'Botha'));
    const big = play([people('inside'), people('outside')], [], many, true);
    always(big, ['Inside', 'inside', 'Outside', 'outside', 'Botha']);
    expect([ids(big[0]!), ids(big[1]!)], 'the first 5,000 are searched').toEqual([['m-04990'], []]);
    for (const x of big) { expect(x.lines.length, 'one log line').toBe(1); expect(x.lines[0]!.text, 'with the count').toMatch(/5[,\s]?\d{3}/); }
    expect(r.flatMap((x) => x.lines).length, 'and none for a small company').toBe(0);
  });

  test('AC-10 Who and what: HR and Administrators only; under 2 or over 60 letters is 400 INVALID_FIELD and nobody is read; each company finds only its own people', async () => {
    once();
    const desk = [...OPEN, ...saved(A, 'TOPICS', answered({ pay: [byPerson('named-a', OLD)] }))];
    const r = play([WHO.emp, WHO.manager, WHO.named, WHO.hr, WHO.hrAdmin, WHO.admin].map((by) => people('first', by)), desk);
    always(r);
    expect(r.map(statusOf)).toEqual([403, 403, 403, 200, 200, 200]);
    const bad: (string | undefined)[] = [undefined, '', ' ', 'a', '  a  ', 'a'.repeat(61)];
    const b = play(bad.map((q) => people(q)));
    always(b);
    b.forEach((x, i) => {
      expect.soft([statusOf(x), bodyOf(x)?.error], `q = ${JSON.stringify(bad[i])}`).toEqual([400, 'INVALID_FIELD']);
      expect.soft(peopleReads(x).length, 'nothing read').toBe(0);
    });
    const good = play([people(' fi '), people('a'.repeat(60)), people(` ${'a'.repeat(60)} `)]);
    expect(good.map(statusOf), 'two, and sixty').toEqual([200, 200, 200]);
    const two = play([people('only-b', WHO.admin), people('first', WHO.adminB), people('first', WHO.adminB, {}, { query: { tenant_id: A }, headers: { 'x-tenant-id': A } }), people(mark(A), WHO.adminB)]);
    always(two);
    const inB = [...ids(two[1]!)].sort();
    expect(inB, 'company B\'s Administrator finds B\'s people').toEqual(['admin-b', 'emp-b', 'hr-b', 'only-b']);
    expect([...ids(two[2]!)].sort(), 'also with A\'s id sent along').toEqual(inB);
    expect([ids(two[0]!), ids(two[3]!)], 'neither finds the other\'s').toEqual([[], []]);
    expect(JSON.stringify(two.slice(1).flatMap((x) => x.calls)).includes(`"${A}"`), 'B asks for no row of A').toBe(false);
  });

  // ------------------------------------------------------------------------------------------------ AC-11

  test('AC-11 Faults: a failed settings, people or sign-in read, in each call, fails the function with one log line and no value or name in it; nothing is saved and nothing is answered as "none"', async () => {
    once();
    const G = { groups: [group(G1, 'Marked group', 'named-a'), group(G2, 'Marked spare', 'emp-a')] };
    const TOP = answered({ pay: [byPerson('named-a', OLD)], leave: [byGroup(G1, OLD)] }, (v) => { at(v, 'pay').name = 'Marked pay'; });
    const desk = [...OPEN, ...saved(A, 'GROUPS', G), ...saved(A, 'TOPICS', TOP), ...saved(A, 'STAND_INS', { stand_ins: [] })];
    const secret = 'Marked-secret';
    const f = (op: string, table: 'help_desk' | 'core_people', has?: string): Partial<Step> => ({ fail: { op, table, ...(has ? { has } : {}), secret } });
    const row = (name: string) => f('GetItem', 'help_desk', `${name}#ACTIVE`);
    const rec = (id: string) => f('Query', 'core_people', `#PERSON#${id}"`);
    const signIn = f('Query', 'core_people', 'by_signin');
    const list = f('Query', 'core_people', 'by_company');
    const newPerson = clone(TOP); at(newPerson, 'hours').answerers = [byPerson('second-a')];
    const newGroup = clone(TOP); at(newGroup, 'hours').answerers = [byGroup(G2)];
    const cases: [string, Step][] = [
      ['all nine: the topics row', getAll(WHO.admin, row('TOPICS'))], ['all nine: the groups row', getAll(WHO.admin, row('GROUPS'))],
      ['all nine: a person named on a topic', getAll(WHO.admin, rec('named-a'))], ['all nine: a person in a group', getAll(WHO.admin, rec('emp-a'))], ['all nine: the saver\'s sign-in', getAll(WHO.admin, signIn)],
      ['topics: the row', getOne('topics', WHO.admin, row('TOPICS'))], ['topics: a person', getOne('topics', WHO.admin, rec('named-a'))], ['topics: the saver\'s sign-in', getOne('topics', WHO.admin, signIn)], ['topics: the saver\'s record', getOne('topics', WHO.admin, rec('admin-a'))],
      ['groups: a person', getOne('groups', WHO.hr, rec('emp-a'))], ['times: the row', getOne('times', WHO.hr, row('TIMES'))],
      ['versions: the rows', versions('topics', WHO.admin, f('Query', 'help_desk'))], ['versions: the saver\'s sign-in', versions('topics', WHO.admin, signIn)],
      ['save topics: the current row', put('topics', 1, newPerson, WHO.admin, row('TOPICS'))], ['save topics: the new person', put('topics', 1, newPerson, WHO.admin, rec('second-a'))], ['save topics: the groups', put('topics', 1, newGroup, WHO.admin, row('GROUPS'))],
      ['save topics: the write', put('topics', 1, newPerson, WHO.admin, { fail: { op: 'TransactWriteItems', secret } })],
      ['save groups: the new person', put('groups', 1, { groups: [...G.groups, group(undefined, 'Marked new', 'second-a')] }, WHO.admin, rec('second-a'))],
      ['save groups: is it in use', put('groups', 1, { groups: [G.groups[0]] }, WHO.admin, row('TOPICS'))], ['groups back to standard: is one in use', standard('groups', 1, WHO.admin, row('TOPICS'))],
      ['save groups: the write', put('groups', 1, { groups: [...G.groups, group(undefined, 'Marked new', 'second-a')] }, WHO.admin, { fail: { op: 'TransactWriteItems', secret } })],
      ['find a person: the list', people('first', WHO.admin, list)], ['find a person: one record', people('first', WHO.admin, f('Query', 'core_people', '#PERSON#'))],
      ['today: the topics', today(WHO.emp, row('TOPICS'))], ['today: the groups', today(WHO.emp, row('GROUPS'))], ['today: the stand-ins', today(WHO.emp, row('STAND_INS'))], ['today: open to staff', today(WHO.emp, row('OPEN'))], ['today: their sign-in', today(WHO.emp, signIn)],
    ];
    const r = play(cases.map(([, s]) => s), desk);
    always(r, [secret, 'named-a', 'second-a', 'Marked', 'second', 'sub-']);
    cases.forEach(([what], i) => {
      expect.soft(r[i]!.threw ? 'failed' : say(r[i]!), what).toBe('failed');
      expect.soft(r[i]!.lines.length, `${what}: one log line`).toBe(1);
    });
    expect(settingRows(r.at(-1)!), 'nothing was saved').toEqual(desk.filter((x) => x.pk.includes(A)).sort((a, b) => (a.sk < b.sk ? -1 : 1)));
    // The second page of the people list too, not only the first.
    const page2 = play([people('first', WHO.admin, { pageSize: 3, fail: { op: 'Query', table: 'core_people', has: 'ExclusiveStartKey', secret } })]);
    expect(page2[0]!.threw ? 'failed' : say(page2[0]!), 'the list\'s second page').toBe('failed');
  });

  // ------------------------------------------------------------------------------------------------ AC-15
  test('AC-15 @pepla-dev On Marula Foods the Administrator finds a person, names them for a topic and that person\'s "today" says so; taken off, it does not', async ({ page, signIn }, testInfo) => {
    test.skip(!ON_DEV, 'Runs on the test system only.');
    test.setTimeout(5 * 60_000);
    // Both widths run at the same moment: another person and another topic each. Never the Marula employee, whose menu NH-459 AC-13 checks.
    const desktop = testInfo.project.name === 'desktop-1280';
    const [prefix, seat, topicId] = desktop ? ['E2E_MANAGER_FACTORY', 'manager-factory', 'equipment'] : ['E2E_ADMIN_FACTORY', 'admin-factory', 'policies'];
    const them = FACTORY.people.find((p) => p.login === seat)!;
    const api = devEmployeesApi();
    const heard = watchIdToken(page);
    const tokenOf = async (env: string): Promise<string> => {
      const login = { email: process.env[`${env}_EMAIL`] ?? '', password: process.env[`${env}_PASSWORD`] ?? '' };
      expect(!!login.email && !!login.password, `the ${env} sign-in is loaded (load-e2e-logins.py)`).toBe(true);
      const last = heard();
      await signIn.open();
      await signIn.signInAs(login);
      await expect.poll(() => heard() !== '' && heard() !== last, { message: `${env}: the sign-in hands over an ID token`, timeout: 60_000 }).toBe(true);
      return heard();
    };
    const admin = await tokenOf('E2E_ADMIN_FACTORY');
    let theirs = admin;
    if (prefix !== 'E2E_ADMIN_FACTORY') { await signedOut({ page } as World); theirs = await tokenOf(prefix); }
    const headers = (t: string) => ({ Authorization: `Bearer ${t}`, 'content-type': 'application/json' });

    const read = async (): Promise<{ version: number; value: { topics: any[] } }> => {
      const r = await page.request.get(`${api}/v1/help-desk/settings/topics`, { headers: headers(admin) });
      expect(r.status(), `GET topics: ${await r.text()}`).toBe(200);
      const b = await r.json();
      return b && 'version' in b ? b : b?.setting ?? b?.settings?.topics;
    };
    /** Changes only this width's topic, from a fresh read each time: the other width may save in between. */
    const answerers = async (next: (now: any[]) => any[]): Promise<void> => {
      let last = '';
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        const { version, value } = await read();
        const topic = value.topics.find((t) => t.id === topicId);
        expect(topic, `Marula Foods has the topic "${topicId}"`).toBeTruthy();
        topic.answerers = next(topic.answerers);
        const r = await page.request.put(`${api}/v1/help-desk/settings/topics`, { headers: headers(admin), data: { expected_version: version, value } });
        last = `${r.status()} ${await r.text()}`;
        if (r.status() !== 409) break;
        testInfo.annotations.push({ type: 'retry', description: `409 at version ${version} (${testInfo.project.name})` });
      }
      expect(last, 'the save').toMatch(/^200 /);
    };
    const today = async (): Promise<unknown> => {
      const r = await page.request.get(`${api}/v1/help-desk/today`, { headers: headers(theirs) });
      expect(r.status(), `GET today: ${await r.text()}`).toBe(200);
      return ((await r.json()) as { answers?: unknown }).answers;
    };
    const isThem = (a: any): boolean => a.kind === 'person' && a.id === them.id;

    // Left behind by a run that was stopped half way.
    let before = (await read()).value.topics.find((t) => t.id === topicId)!.answerers as any[];
    if (before.some(isThem)) { await answerers(() => []); before = []; }
    expect(await today(), 'nobody named them yet').toBe(false);
    try {
      const q = await page.request.get(`${api}/v1/help-desk/people?q=${encodeURIComponent(them.last)}`, { headers: headers(admin) });
      expect(q.status(), `GET people: ${await q.text()}`).toBe(200);
      const found = ((await q.json()) as { people: any[] }).people.find((p) => p.person_id === them.id);
      expect(found, `the search finds ${them.first} ${them.last}`).toMatchObject({ name: `${them.first} ${them.last}`, sign_in: true });
      await answerers(() => [{ kind: 'person', id: found.person_id }]);
      expect(await today(), 'named on a topic').toBe(true);
      const now = await read();
      expect(now.value.topics.find((t) => t.id === topicId)!.answerers[0], 'the server set when').toMatchObject({ kind: 'person', id: them.id, since: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) });
      expect((now as any).people?.[them.id]?.name, 'and gives their name').toBe(`${them.first} ${them.last}`);
    } finally {
      await answerers((now) => (now.some(isThem) ? before : now));
    }
    expect(await today(), 'taken off').toBe(false);
  });
});
