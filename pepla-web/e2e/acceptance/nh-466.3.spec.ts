import { ON_DEV, expect, test } from './support/fixtures';
import * as mine from './support/nh-465/world';
import { A, LEAVE, LETTERS, PAY, WHO, answered, assign, bodyOf, by, ids, limit, list, nameOf, one, play, q, reply, say, standIns, statusOf, withReaders, type Played, type StandIn } from './support/nh-466/world';
import type { Row } from './support/nh-458/world';

/**
 * Child lock nh-466.3 (31 Dec 2026): NH-466 AC-5b, written by the second card to merge (NH-470), as spec NH-466 section 2 asks. HR's stand-in (NH-470, 6.2)
 * and NH-466's calls together: the list and its counts, one question, who reads it, who stands in, a handover and a limit. Server only, once, at 1280.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the functions.');
/** Three days, by the clock in South Africa. */
const [BEFORE, FIRST, LAST, AFTER] = ['2027-01-10T21:59:59.000Z', '2027-01-10T22:00:00.000Z', '2027-01-13T21:59:59.000Z', '2027-01-13T22:00:00.000Z'];
const SAVED = '2027-01-08T08:00:00.000Z';
/** Second is no colleague of HR's; Hr is in HR and is away. */
const away = (more: Record<string, unknown> = {}) => ({ away_id: 'hr-a', person_id: 'second-a', from: '2027-01-11', to: '2027-01-13', since: SAVED, away_in_hr: true, ...more }) as unknown as StandIn;
const DAY = '2027-01-10T22:00:00.000Z';
const STATES = ['WAITING', 'EMPLOYEE', 'CLOSED'] as const;
const sorted = (xs: string[]) => [...xs].sort();
/** In each state: on the first day and just before it, under a topic of everyone in HR, one of somebody named, and none. Then those that are nobody else's business. */
const DESK: Row[] = [
  ...answered({ pay: [by.name('named-a')] }),
  ...STATES.flatMap((state) => ([['old', BEFORE], ['new', DAY]] as const).flatMap(([age, at]) => [LEAVE, LETTERS, PAY, null].flatMap((topic) => q(`${state[0]}-${topic?.id ?? 'none'}-${age}`, { state, at, topic })))),
  ...q('own', { topic: LEAVE, at: DAY, asker: 'second-a' }), ...q('theirs', { topic: LEAVE, at: DAY, asker: 'hr-a' }), ...q('shut', { topic: LEAVE, at: DAY, limit: ['hrtwo-a'] }), ...q('shut-me', { topic: LEAVE, at: DAY, limit: ['hrtwo-a', 'second-a'] }),
];
const ALL = [...new Set(DESK.filter((r) => r.sk === 'HEAD').map((r) => String(r['question_id'])))];
const OPEN = sorted([...STATES.flatMap((s) => ['leave', 'letters', 'none'].map((t) => `${s[0]}-${t}-new`)), 'shut-me']);
const MARKED = [...DESK, ...standIns([away()])];
const TABS = ['hr', 'employee', 'closed'];

test.describe('NH-466 with NH-470: HR\'s stand-in (helpDeskHr, once, at 1280)', () => {
  test('AC-5b The list and its counts hold exactly what HR\'s stand-in can open, from the first to the last moment of their dates; before and after there is no list', async () => {
    once();
    for (const [what, now, in_] of [['a second before', BEFORE, false], ['the first moment', FIRST, true], ['the last moment', LAST, true], ['the moment after', AFTER, false]] as [string, string, boolean][]) {
      const r = play([...TABS.map((tab) => list(WHO.second, { tab }, { now, quiet: true })), list(WHO.second, { q: 'topic' }, { now, quiet: true }), ...ALL.map((id) => one(WHO.second, id, { now, quiet: true }))], MARKED);
      const can = ALL.filter((_id, i) => statusOf(r[TABS.length + 1 + i]!) === 200);
      expect.soft(sorted(can), `${what}: what they can open`).toEqual(in_ ? OPEN : []);
      const tabs = r.slice(0, TABS.length);
      if (!in_) { expect.soft(tabs.map((x) => [statusOf(x), bodyOf(x)]), `${what}: no list`).toEqual(TABS.map(() => [403, { error: 'Forbidden' }])); continue; }
      expect.soft(tabs.map(statusOf), `${what}: ${tabs.map(say).join(' ').slice(0, 400)}`).toEqual([200, 200, 200]);
      expect.soft(sorted(tabs.flatMap(ids)), `${what}: the list is what they can open`).toEqual(sorted(can));
      const sizes = tabs.map((x) => ids(x).length);
      expect.soft(sizes, `${what}: in each tab`).toEqual([4, 3, 3]);
      for (const x of tabs) expect.soft(bodyOf(x).counts, `${what}: the counts`).toEqual({ hr: sizes[0], employee: sizes[1] });
      expect.soft(tabs.map((x) => bodyOf(x).total), `${what}: the totals`).toEqual(sizes);
      expect.soft(tabs.map((x) => sorted(bodyOf(x).choices.topics.map((t: { id: string }) => t.id))), `${what}: a topic of somebody else is no choice`).toEqual(TABS.map(() => ['leave', 'letters', 'none']));
    }
  });

  test('AC-5b The mark alone gives no list: without it, or when the person away is not in HR now', async () => {
    once();
    for (const [what, entry] of [['no mark', away({ away_in_hr: false })], ['marked, but not in HR now', away({ away_id: 'away-a' })]] as [string, StandIn][]) {
      const r = play([...TABS.map((tab) => list(WHO.second, { tab }, { now: FIRST, quiet: true })), ...OPEN.map((id) => one(WHO.second, id, { now: FIRST, quiet: true }))], [...DESK, ...standIns([entry])]);
      expect.soft([...new Set(r.map(statusOf))], what).toEqual([403]);
    }
  });

  test('AC-5b A reply by HR\'s stand-in is saved once and answered with the question; when it crosses the end of the mark they get the refusal and no word of it', async () => {
    once();
    const r = play([reply(WHO.second, {}, { now: FIRST }, 'W-leave-new')], MARKED);
    expect.soft([statusOf(r[0]!), bodyOf(r[0]!).id, bodyOf(r[0]!).state], say(r[0]!)).toEqual([200, 'W-leave-new', 'EMPLOYEE']);
    const crossed = play([reply(WHO.second, {}, { now: FIRST, land: { help_desk: [...q('W-leave-new', { topic: LEAVE, at: DAY, version: 2 }), ...standIns([away({ away_in_hr: false })])] } }, 'W-leave-new')], MARKED);
    expect.soft([statusOf(crossed[0]!), bodyOf(crossed[0]!)], 'judged again without the mark').toEqual([403, { error: 'Forbidden' }]);
  });

  test('AC-5b One question: HR and the employee are told of HR\'s stand-in, and HR sees who they stand in for, on the days it holds', async () => {
    once();
    const them = [{ name: nameOf('second-a'), for: nameOf('hr-a') }];
    for (const [what, now, id, want] of [
      ['the first day', FIRST, 'W-leave-new', them], ['the last day', LAST, 'W-none-new', them], ['the day after', AFTER, 'W-leave-new', []], ['asked before they stood in', FIRST, 'W-leave-old', []], ['a topic of somebody named', FIRST, 'W-pay-new', []],
      ['a limit without them', FIRST, 'shut', []], ['a limit with them', FIRST, 'shut-me', them],
    ] as [string, string, string, typeof them][]) {
      const [hr, told, self] = play([one(WHO.hr2, id, { now }), mine.one(WHO.sipho, id, { now }), one(WHO.second, id, { now })], MARKED) as [Played, Played, Played];
      expect.soft(bodyOf(hr).answered_by.stand_ins, `${what}: who stands in`).toEqual(want);
      expect.soft(statusOf(self) === 200, `${what}: and they can open it, or not`).toBe(want.length > 0);
      expect.soft(bodyOf(hr).readers, `${what}: HR reads what the employee is told`).toEqual(bodyOf(told).readers);
      expect.soft(bodyOf(told).readers.names.includes(nameOf('second-a')), `${what}: the employee is told of them`).toBe(want.length > 0);
      if (want.length) expect.soft(bodyOf(self).answered_by.stand_ins, `${what}: they see the same`).toEqual(want);
    }
    // Standing in for HR and, on the same days, for somebody who answers nothing: named once, for HR.
    const two = play([one(WHO.second, 'W-leave-new', { now: FIRST })], [...DESK, ...standIns([away(), away({ away_id: 'away-a', away_in_hr: false })])]);
    expect.soft(bodyOf(two[0]!).answered_by?.stand_ins, 'two people away').toEqual(them);
  });

  test('AC-5b HR hands over to HR\'s stand-in and limits to them by the same rule: they have a list, they can be chosen, and only while it holds', async () => {
    once();
    for (const [what, now, holds] of [['while it holds', FIRST, true], ['the day after', AFTER, false]] as [string, string, boolean][]) {
      const r = play([
        withReaders(WHO.hr2, 'W-leave-new', { now }), limit(WHO.hr2, { people: ['hrtwo-a', 'second-a'] }, { now }, 'W-leave-new'), one(WHO.second, 'W-leave-new', { now }), assign(WHO.hr2, { person_id: 'second-a' }, { now }, 'W-letters-new'),
      ], MARKED);
      expect.soft(bodyOf(r[0]!).choose.some((c: { person_id: string }) => c.person_id === 'second-a'), `${what}: to choose from`).toBe(holds);
      expect.soft([statusOf(r[1]!), bodyOf(r[1]!).code], `${what}: limited to them`).toEqual(holds ? [200, undefined] : [400, 'CANNOT_READ']);
      expect.soft(statusOf(r[2]!), `${what}: and they open it, or not`).toBe(holds ? 200 : 403);
      expect.soft([statusOf(r[3]!), bodyOf(r[3]!).has_list], `${what}: handed over`).toEqual([200, holds]);
    }
  });
});
