import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load as readYaml } from 'js-yaml';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO } from './support/infra-harness';
import { allowed } from './support/nh-458/world';
import { signOutInApp } from './support/nh-459/world';
import { devEmployeesApi, watchIdToken } from './support/nh-411/company-name';
import {
  A, B, CREATE, DESK, GET, IN_A_YEAR, LIST, NOW, PUBLISH, PUT, SEVEN, TODAY, TOMORROW, UNPUBLISH, VERSIONS, WHO,
  article, bodyOf, create, faq, get, itemRow, link, list, made, play, publish, put, raw, requestId, searchRows, searchText, staff, statusOf, topicsRow, unpublish, versionRows, versions, writes,
  type Body, type Played, type Step,
} from './support/nh-461/world';
import type { Row } from './support/nh-458/world';

const DAY = 86_400_000;

/**
 * NH-461 (HD-04, amber): HR writes and publishes articles, questions with answers, and links. This file holds the server (AC-1 to AC-13) and the
 * one dev test (AC-18). The pages (AC-14 to AC-17) are in nh-461-pages.spec.ts. Spec onboarding-cards/specs/NH-461.md (check round 2 PASS). What
 * these tests pin beyond the spec is in cards/nh-461.md (T-461.n).
 *
 * The real helpDeskHr and helpDeskMe run in a plain Node process against nh-458's stand-in AWS, which refuses whatever each function's own role
 * would refuse. The tables are kept between the steps of a story, so staff are judged by the very rows HR's call wrote.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the functions, with no browser.');

/** The month's count is left out: from NH-462 on, a staff member who opens an answer adds one to it (one UpdateItem on the #STATS row). */
const monthCount = (c: { op: string; input?: any }): boolean => c.op === 'UpdateItem' && String(c.input?.Key?.pk?.S ?? c.input?.Key?.pk ?? '').endsWith('#STATS');
const okWrites = (r: Played) => writes(r).filter((c) => !c.error && !monthCount(c));
/** What holds for every answer of every call. `secret` words may be in no log line. */
function always(results: Played[], secret: string[] = []): void {
  const bad: string[] = [];
  const look = (r: Played): void => {
    const code = r.value?.statusCode;
    const text = String(r.value?.body ?? '');
    if (code !== undefined && Object.entries(r.value.headers ?? {}).find(([k]) => k.toLowerCase() === 'cache-control')?.[1] !== 'no-store') bad.push(`no "no-store" on ${code}`);
    for (const c of r.calls) {
      if (c.ai || c.service === 'network') bad.push(`called ${c.service} ${c.op}`);
      if (c.error === 'AccessDeniedException') bad.push(`the role refuses ${c.op} ${JSON.stringify(c.input).slice(0, 300)}`);
      if (/Delete/.test(c.op)) bad.push(`deletes: ${c.op}`);
    }
    if (code >= 400 && okWrites(r).length) bad.push(`a refused call (${code}) wrote`);
    if (okWrites(r).length > 1 || okWrites(r).some((c) => c.op !== 'TransactWriteItems')) bad.push(`not one transaction: ${okWrites(r).map((c) => c.op).join(', ')}`);
    if (/"(rev|words_bytes|confirmed_by|created_by|changed_by|saved_by|published_by)"|sub-[a-z0-9]+-[ab]\b/.test(text)) bad.push(`an answer carries a server-only field: ${text.slice(0, 300)}`);
    for (const l of r.lines) for (const m of ['First ask your', 'How we book', 'payday', 'fund.example', 'Naledi', 'Khoza', '@nh458', ...secret]) if (l.text.includes(m)) bad.push(`a log line holds "${m}": ${l.text.slice(0, 200)}`);
    if (r.crossed) look(r.crossed);
  };
  results.forEach(look);
  expect([...new Set(bad)], 'what holds for every answer').toEqual([]);
}
const id0 = (r: Played | undefined): string => bodyOf(r!).id as string;
/** Plays one create first, then the story that uses its id. The id comes from the server, so the first run finds it. */
function story(first: Step, then: (id: string) => Step[], desk: Row[] = DESK): { id: string; r: Played[] } {
  const id = id0(play([first], desk)[0]);
  expect(id, 'the first save answers an id').toMatch(/^itm_[A-Za-z0-9]{26}$/);
  return { id, r: play([first, ...then(id)], desk) };
}
const statuses = (r: Played[]) => r.map(statusOf);
const reach = (r: Played[]) => r.map((x) => (allowed(x as never) ? 'allowed' : String(statusOf(x))));
const NO = ['404', '404', '404'];
// child lock nh-461.2 (30 Dec 2026, NH-463 HD-06): the second call is the item's file. An article, a question or a link has none, so once documents are
// built that call answers 404 to everyone (NH-463 section 4: it goes by whether the version has a file); reading the item and "this helped" still
// tell who may see it. nh-463.spec.ts AC-11 holds who may open a document's file.
const YES = ['allowed', '404', 'allowed'];
const content = (b: Body): Body => { const { request_id: _r, version: _v, ...rest } = b; return rest; };

// ---------------------------------------------------------------- AC-1 to AC-5

test.describe('AC-1: three kinds, each a draft', () => {
  for (const [name, body] of [['a question', faq()], ['an article', article()], ['a link', link()]] as const) {
    test(`${name}: saved as version 1 of a draft, and read back exactly as typed`, () => {
      once();
      const { id, r } = story(create({ ...body, request_id: 'req-ac1-0001', title: `  ${String(body['title'])} ` }), (i) => [get(i), versions(i)]);
      const [made1, read, old] = r as [Played, Played, Played];
      expect(statuses(r)).toEqual([201, 200, 200]);
      const want = { id, ...content(body), state: 'DRAFT', version: 1, published_version: null, confirmed_at: null, confirmed_by_name: null, searchable: true };
      expect(bodyOf(made1), 'the answer to the save').toMatchObject(want);
      expect(bodyOf(read), 'the item as read').toEqual(bodyOf(made1));
      expect(Object.keys(bodyOf(read)).filter((k) => (body['kind'] === 'link' ? ['words'] : ['summary', 'url']).includes(k) && bodyOf(read)[k] !== null), 'fields of the other kinds').toEqual([]);
      const bytes = body['kind'] === 'link' ? 0 : Buffer.byteLength(String(body['words']));
      const row = itemRow(made1, id);
      expect(row, 'the item row').toMatchObject({
        tenant_id: A, item_id: id, state: 'DRAFT', kind: body['kind'], title: body['title'], topic_id: body['topic_id'], audience: body['audience'], review_on: IN_A_YEAR, rev: 1, version: 1, words_bytes: bytes, searchable: true,
        created_at: NOW, created_by: 'sub-hr-a', changed_at: NOW, changed_by: 'sub-hr-a',
      });
      if (body['kind'] === 'link') expect(row).toMatchObject({ summary: body['summary'], url: body['url'] });
      else expect(JSON.stringify(row), 'no text on the item row, so the list stays cheap').not.toContain('\\n');
      expect([row.published_version ?? null, row.confirmed_at ?? null, row.confirmed_by ?? null, row.confirmed_by_name ?? null]).toEqual([null, null, null, null]);
      const rows = versionRows(made1, id);
      expect(rows.map((v) => v.sk)).toEqual(['V#0001']);
      expect(rows[0]).toMatchObject({ tenant_id: A, item_id: id, version: 1, ...content(body), saved_at: NOW, saved_by: 'sub-hr-a' });
      expect(bodyOf(old).versions).toHaveLength(1);
      expect(searchText(made1), 'nothing of a draft is in the search rows').not.toMatch(/ask your manager|25th|forms/);
      always(r);
    });
  }
});

test('AC-2: staff cannot open a draft; they can after publish, and not after it is taken off; its words are in the search rows only in between', () => {
  once();
  const { id, r } = story(create(article({ request_id: 'req-ac2-0001', words: 'Zebra crossing words' })), (i) => [
    ...staff(i, WHO.emp), publish(i, 1), ...staff(i, WHO.emp), unpublish(i, 1), ...staff(i, WHO.emp),
    put(i, 1, article({ words: 'Giraffe words' })), publish(i, 2), put(i, 2, article({ words: 'Hippo words' })), unpublish(i, 3), ...staff(i, WHO.emp),
  ]);
  expect(reach(r.slice(1, 4)), 'a new draft').toEqual(NO);
  expect(reach(r.slice(5, 8)), 'published').toEqual(YES);
  expect(reach(r.slice(9, 12)), 'taken off').toEqual(NO);
  expect(reach(r.slice(16, 19)), 'taken off with a waiting change').toEqual(NO);
  const [made1, live, off, saved, live2, waiting, off2] = [0, 4, 8, 12, 13, 14, 15].map((i) => r[i]!) as [Played, Played, Played, Played, Played, Played, Played];
  expect([made1, live, off, saved, live2, waiting, off2].map(statusOf)).toEqual([201, 200, 200, 200, 200, 200, 200]);
  expect([made1, live, off, saved, live2, waiting, off2].map((x) => searchText(x).trim()), 'what the search rows say after each step').toEqual(['', 'Zebra crossing words', '', '', 'Giraffe words', 'Giraffe words', '']);
  const row = searchRows(live).find((x) => x.sk === `${id}#1`);
  expect(row, 'the search row').toMatchObject({ tenant_id: A, item_id: id, version: 1, words: { gz: 'Zebra crossing words' } });
  expect(itemRow(off, id)).toMatchObject({ state: 'OFF', published_version: 1, version: 1 });
  expect(itemRow(off2, id), 'taken off: the item row follows the latest version').toMatchObject({ state: 'OFF', version: 3, words_bytes: 11, searchable: true });
  expect(bodyOf(off2)).toMatchObject({ state: 'OFF', version: 3, words: 'Hippo words', published_version: 2 });
  always(r, ['Zebra', 'Giraffe', 'Hippo']);
});

test('AC-2: a link has no words in search, and taking off twice, or taking off a draft, writes nothing', () => {
  once();
  const { id, r } = story(create(link({ request_id: 'req-ac2-0002' })), (i) => [unpublish(i, 1), publish(i, 1), unpublish(i, 1), unpublish(i, 1)]);
  expect(statuses(r)).toEqual([201, 200, 200, 200, 200]);
  expect(r.map((x) => okWrites(x).length)).toEqual([1, 0, 1, 1, 0]);
  expect(searchText(r[2]!).trim()).toBe('');
  expect(itemRow(r[2]!, id)).toMatchObject({ state: 'PUBLISHED', words_bytes: 0, searchable: true, summary: 'Your balance and your forms.' });
  expect(r.map((x) => bodyOf(x).state)).toEqual(['DRAFT', 'DRAFT', 'PUBLISHED', 'OFF', 'OFF']);
  always(r);
});

test('AC-3: who sees it: one department only, and only HR', () => {
  once();
  const everyone = [WHO.packing, WHO.dispatch, WHO.nowhere, WHO.hr, WHO.emp, WHO.manager, WHO.admin];
  const packing = story(create(article({ request_id: 'req-ac3-0001', audience: { kind: 'department', department: 'Packing' } })), (i) => [publish(i, 1), ...everyone.flatMap((p) => staff(i, p))]);
  expect(everyone.map((p, i) => [p.name, reach(packing.r.slice(2 + i * 3, 5 + i * 3))])).toEqual(everyone.map((p) => [p.name, p === WHO.packing ? YES : NO]));
  const hr = story(create(article({ request_id: 'req-ac3-0002', audience: { kind: 'hr' } })), (i) => [publish(i, 1), ...everyone.flatMap((p) => staff(i, p))]);
  expect(everyone.map((p, i) => [p.name, reach(hr.r.slice(2 + i * 3, 5 + i * 3))])).toEqual(everyone.map((p) => [p.name, p === WHO.hr ? YES : NO]));
  always([...packing.r, ...hr.r]);
});

test('AC-3: a department is kept letter for letter, never tidied', () => {
  once();
  for (const department of ['Packing ', ' packing', 'PACKING', 'Étage  2']) {
    const { id, r } = story(create(article({ request_id: 'req-ac3-0003', audience: { kind: 'department', department } })), (i) => [publish(i, 1), ...staff(i, WHO.packing)]);
    expect(itemRow(r[1]!, id).audience).toEqual({ kind: 'department', department });
    expect(bodyOf(r[1]!).audience).toEqual({ kind: 'department', department });
    expect(reach(r.slice(2)), `"${department}" is not Packing`).toEqual(NO);
  }
});

test.describe('AC-4: a change to a live answer waits until it is published', () => {
  const PACKING = { kind: 'department', department: 'Packing' };
  const LATER = '2027-01-11T10:00:00.000Z';
  const pairs: [string, Body, Body][] = [
    ['an article', article({ words: 'Old words' }), article({ title: 'New title', words: 'New words, longer', topic_id: 'pay', audience: PACKING, review_on: '2027-06-01' })],
    ['a link', link(), link({ title: 'New title', summary: 'New line', url: 'https://new.example/', topic_id: 'leave', audience: PACKING, review_on: '2027-06-01' })],
    ['an answer opened to everyone', faq({ audience: PACKING }), faq({ audience: { kind: 'all' } })],
  ];
  for (const [name, before, after] of pairs) {
    test(`${name}: rows, rights and the list stay as published, then all move together`, () => {
      once();
      const { id, r } = story(create({ ...before, request_id: 'req-ac4-0001' }), (i) => [
        publish(i, 1), put(i, 1, after, WHO.hr2, { now: LATER }), get(i), list(), ...staff(i, WHO.packing), ...staff(i, WHO.dispatch), publish(i, 2), list(), ...staff(i, WHO.packing), ...staff(i, WHO.dispatch),
      ]);
      const [, live, saved, read, shown] = r as [Played, Played, Played, Played, Played];
      expect(statuses([live, saved, read, shown, r[11]!, r[12]!])).toEqual([200, 200, 200, 200, 200, 200]);
      const moved = ['version', 'rev', 'changed_at', 'changed_by'];
      const still = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).filter(([k]) => !moved.includes(k)));
      expect(still(itemRow(saved, id)), 'the item row, but for the four fields that count the change').toEqual(still(itemRow(live, id)));
      expect(moved.map((k) => itemRow(saved, id)[k])).toEqual([2, itemRow(live, id).rev + 1, LATER, 'sub-hr2-a']);
      expect(searchRows(saved), 'the search row').toEqual(searchRows(live));
      const waiting = { ...content(after), id, state: 'PUBLISHED', version: 2, published_version: 1, confirmed_at: NOW, confirmed_by_name: 'Naledi Khoza', searchable: true };
      expect(bodyOf(saved), 'the save answers the waiting change').toMatchObject(waiting);
      expect(bodyOf(read), 'so does a read').toEqual(bodyOf(saved));
      const inList = (x: Played) => bodyOf(x).items.find((i: { id: string }) => i.id === id);
      const { words: _w, ...listed } = content(before) as { words?: unknown };
      expect(inList(shown), 'the list shows what staff find').toMatchObject({ ...listed, state: 'PUBLISHED', version: 2, published_version: 1 });
      const sees = (b: Body, dept: string) => ((b['audience'] as { kind: string }).kind === 'all' || dept === 'Packing' ? YES : NO);
      expect([reach(r.slice(5, 8)), reach(r.slice(8, 11))], 'before publishing').toEqual([sees(before, 'Packing'), sees(before, 'Dispatch')]);
      expect([reach(r.slice(13, 16)), reach(r.slice(16, 19))], 'after publishing').toEqual([sees(after, 'Packing'), sees(after, 'Dispatch')]);
      const { words, ...facing } = content(after) as { words?: string };
      expect(itemRow(r[11]!, id)).toMatchObject({ ...facing, state: 'PUBLISHED', version: 2, published_version: 2, words_bytes: Buffer.byteLength(words ?? ''), searchable: true });
      expect(searchRows(r[11]!).find((x) => x.sk === `${id}#1`)).toMatchObject({ version: 2, words: { gz: words ?? '' } });
      expect(inList(r[12]!)).toMatchObject({ ...facing, version: 2, published_version: 2 });
      always(r);
    });
  }
  test('an item that went over the search limit keeps searchable false through a save', () => {
    once();
    const r = play([put('i-over', 1, article({ words: 'Short now' })), list()], [...DESK, ...made({ id: 'i-over', searchable: false })]);
    expect(statuses(r)).toEqual([200, 200]);
    expect(itemRow(r[0]!, 'i-over')).toMatchObject({ searchable: false, version: 2, published_version: 1 });
    expect([bodyOf(r[0]!).searchable, bodyOf(r[1]!).items[0].searchable]).toEqual([false, false]);
  });
  test('a draft, and one taken off, follow each save', () => {
    once();
    for (const state of ['DRAFT', 'OFF']) {
      const next = article({ title: 'Changed', words: 'Four', topic_id: 'leave', audience: { kind: 'hr' }, review_on: '2027-03-01' });
      const [r] = play([put('i-1', 1, next)], [...DESK, ...made({ id: 'i-1', state })]) as [Played];
      const { words: _w, ...facing } = content(next) as { words?: string };
      expect(itemRow(r, 'i-1')).toMatchObject({ ...facing, state, version: 2, rev: 2, words_bytes: 4, searchable: true });
      expect(searchText(r).trim()).toBe('');
      expect(bodyOf(r)).toMatchObject({ ...content(next), state, version: 2 });
    }
  });
});

test.describe('AC-5: who confirmed it, and when', () => {
  const LATER = '2027-02-01T07:00:00.000Z';
  test('publishing records the name and time, publishing again moves them, saving does not', () => {
    once();
    const { id, r } = story(create(article({ request_id: 'req-ac5-0001' })), (i) => [publish(i, 1), publish(i, 1, WHO.hr2, { now: LATER }), put(i, 1, article({ title: 'Other' }), WHO.hr, { now: '2027-02-02T07:00:00.000Z' }), unpublish(i, 2)]);
    expect(statuses(r)).toEqual([201, 200, 200, 200, 200]);
    expect(bodyOf(r[1]!)).toMatchObject({ state: 'PUBLISHED', confirmed_at: NOW, confirmed_by_name: 'Naledi Khoza', published_version: 1 });
    expect(itemRow(r[1]!, id)).toMatchObject({ confirmed_at: NOW, confirmed_by: 'sub-hr-a', confirmed_by_name: 'Naledi Khoza' });
    expect(versionRows(r[1]!, id)[0]).toMatchObject({ published_at: NOW, published_by: 'sub-hr-a', saved_at: NOW, saved_by: 'sub-hr-a' });
    for (const x of [r[2]!, r[3]!]) {
      expect(bodyOf(x)).toMatchObject({ confirmed_at: LATER, confirmed_by_name: 'Pieter Botha' });
      expect(itemRow(x, id)).toMatchObject({ confirmed_at: LATER, confirmed_by: 'sub-hr2-a', confirmed_by_name: 'Pieter Botha' });
    }
    expect(versionRows(r[2]!, id), 'publishing again makes no new version').toHaveLength(1);
    expect(versionRows(r[3]!, id)[1].published_at ?? null, 'a saved change is not published').toBeNull();
    always(r, ['Pieter', 'Botha']);
  });
  test('a sign-in with no name leaves the name empty, and the email is nowhere', () => {
    once();
    const { id, r } = story(create(article({ request_id: 'req-ac5-0002' }), WHO.noName), (i) => [publish(i, 1, WHO.noName), get(i), list(), versions(i)]);
    expect(statuses(r)).toEqual([201, 200, 200, 200, 200]);
    expect(bodyOf(r[1]!).confirmed_by_name).toBeNull();
    expect(itemRow(r[1]!, id).confirmed_by_name ?? null).toBeNull();
    expect(itemRow(r[1]!, id).confirmed_by).toBe('sub-hr-a');
    expect(JSON.stringify([r.map((x) => x.value?.body), r[4]!.rows]), 'the email').not.toContain('@nh458.example');
  });
});

// ---------------------------------------------------------------- AC-6

test.describe('AC-6: an older copy never wins', () => {
  test('two saves from version 1, and publish or take off with an old number', () => {
    once();
    const { id, r } = story(create(article({ request_id: 'req-ac6-0001' })), (i) => [
      put(i, 1, article({ title: 'First' })), put(i, 1, article({ title: 'Second' }), WHO.hr2), publish(i, 1), publish(i, 3), publish(i, 2), put(i, 1, article()), unpublish(i, 1), unpublish(i, 7), get(i),
    ]);
    expect(statuses(r)).toEqual([201, 200, 409, 409, 409, 200, 409, 409, 409, 200]);
    for (const i of [2, 3, 4, 6, 7, 8]) expect(bodyOf(r[i]!)).toEqual({ error: 'STALE_VERSION', version: 2 });
    expect(bodyOf(r[9]!)).toMatchObject({ title: 'First', state: 'PUBLISHED', version: 2, published_version: 2 });
    expect(versionRows(r[9]!, id)).toHaveLength(2);
    always(r);
  });

  const HR_ONLY = { kind: 'hr' };
  const OPEN_UP = article({ title: 'For everyone now', words: 'Not checked yet', audience: { kind: 'all' } });
  const CALLS_OF: Record<string, (id: string, who: (typeof WHO)[keyof typeof WHO], more?: Partial<Step>) => Step> = {
    save: (id, who, more = {}) => put(id, 1, OPEN_UP, who, more),
    'other save': (id, who, more = {}) => put(id, 1, article({ title: 'Mine', audience: HR_ONLY }), who, more),
    publish: (id, who, more = {}) => publish(id, 1, who, more),
    'take off': (id, who, more = {}) => unpublish(id, 1, who, more),
  };
  const PAIRS: [string, string, string][] = [
    ['DRAFT', 'save', 'other save'], ['DRAFT', 'save', 'publish'], ['DRAFT', 'publish', 'save'], ['DRAFT', 'publish', 'publish'],
    ['PUBLISHED', 'save', 'other save'], ['PUBLISHED', 'save', 'take off'], ['PUBLISHED', 'take off', 'save'], ['PUBLISHED', 'save', 'publish'], ['PUBLISHED', 'publish', 'save'],
    ['PUBLISHED', 'publish', 'take off'], ['PUBLISHED', 'take off', 'publish'], ['PUBLISHED', 'take off', 'take off'], ['OFF', 'save', 'publish'], ['OFF', 'publish', 'save'],
  ];
  for (const rev of [1, undefined]) {
    test(`a ${rev ? 'counted row' : 'row with no counter yet'}: the other person's call lands between the read and the write`, () => {
      once();
      for (const [state, mine, theirs] of PAIRS) {
        const rows = made({ id: 'i-1', state, audience: HR_ONLY }).map((x) => { if (x.sk !== 'ITEM#i-1') return x; const { rev: _r, ...rest } = x as Row & { rev?: number }; return (rev === undefined ? rest : x) as Row; });
        const desk = [...DESK, ...rows];
        const why = `${state}: ${mine}, with ${theirs} landing in between`;
        const [r, view] = play([CALLS_OF[mine]!('i-1', WHO.hr, { cross: CALLS_OF[theirs]!('i-1', WHO.hr2) }), ...staff('i-1', WHO.emp)], desk) as [Played, Played];
        const [alone] = play([CALLS_OF[theirs]!('i-1', WHO.hr2)], desk) as [Played];
        expect([statusOf(r.crossed!), statusOf(r)], why).toEqual([200, 409]);
        expect(bodyOf(r), why).toEqual({ error: 'STALE_VERSION', version: itemRow(alone, 'i-1').version });
        expect(r.rows, `${why}: the loser changed nothing`).toEqual(alone.rows);
        const row = itemRow(r, 'i-1');
        if (row.state === 'PUBLISHED') {
          const shown = versionRows(r, 'i-1').find((v) => v.version === row.published_version);
          expect([row.title, row.audience, Boolean(shown.published_at)], `${why}: staff are judged by what was published`).toEqual([shown.title, shown.audience, true]);
        }
        expect(reach([view]), `${why}: only HR may read it`).toEqual(['404']);
        always([r]);
      }
    });
  }

  test('two writes at the same moment (the database says "conflict"): the same 409, with the number now latest', () => {
    once();
    for (const reasons of [['TransactionConflict'], ['None', 'TransactionConflict'], ['TransactionConflict', 'ConditionalCheckFailed']]) {
      const desk = [...DESK, ...made({ id: 'i-1' })];
      const fail = { op: 'TransactWriteItems', reasons };
      const r = play([put('i-1', 1, OPEN_UP, WHO.hr, { fail }), publish('i-1', 1, WHO.hr, { fail }), unpublish('i-1', 1, WHO.hr, { fail }), get('i-1')], desk);
      expect(statuses(r), reasons.join()).toEqual([409, 409, 409, 200]);
      for (const x of r.slice(0, 3)) expect(bodyOf(x)).toEqual({ error: 'STALE_VERSION', version: 1 });
      always(r);
    }
  });
});

// ---------------------------------------------------------------- AC-7

test.describe('AC-7: sent twice', () => {
  const REQ = 'req-ac7-0001';
  test('the same request again: one item, 201 then 200, whatever has changed around it', () => {
    once();
    const again = (more: Body = {}, s: Partial<Step> = {}) => create(article({ request_id: REQ, ...more }), WHO.hr, s);
    const full = Array.from({ length: 1000 }, (_x, i) => made({ id: `i-${i}`, state: 'DRAFT' })[0]!);
    const { id, r } = story(again(), () => [
      again(), again({ review_on: '2027-09-09' }), again({ title: '  How we book leave ', words: 'First ask your manager.\n\nThen fill in the form.' }), again({}, { now: '2028-03-01T08:00:00.000Z' }), again({ review_on: undefined }), again({}, { put: [topicsRow(A, ['leave'])] }), again({}, { put: full }),
    ]);
    expect(statuses(r)).toEqual([201, 200, 200, 200, 200, 200, 200, 200]);
    for (const x of r.slice(1)) { expect(bodyOf(x)).toEqual(bodyOf(r[0]!)); expect(writes(x)).toEqual([]); }
    expect(r[3]!.rows.filter((x) => x.sk.startsWith('ITEM#'))).toHaveLength(1);
    expect(id).toBe(id0(r[1]));
    always(r);
  });
  test('again after the item was changed and published: the item as it is now', () => {
    once();
    const { r } = story(create(article({ request_id: REQ })), (i) => [put(i, 1, article({ title: 'Changed', words: 'New words' })), publish(i, 2), create(article({ request_id: REQ })), create(article({ request_id: REQ, title: 'Changed', words: 'New words' }))]);
    expect(statuses(r)).toEqual([201, 200, 200, 200, 409]);
    expect(bodyOf(r[3]!)).toEqual(bodyOf(r[2]!));
    expect(bodyOf(r[3]!)).toMatchObject({ title: 'Changed', words: 'New words', state: 'PUBLISHED', version: 2 });
    expect(bodyOf(r[4]!), 'compared with version 1, not the latest').toEqual({ error: 'REQUEST_USED', id: id0(r[0]) });
  });
  test('other content under the same request: 409 with the id of the caller\'s own item, for every field that counts', () => {
    once();
    const other: [Body, Body][] = [
      ...[{ title: 'Another title' }, { words: 'Other words' }, { topic_id: 'pay' }, { audience: { kind: 'hr' } }, { audience: { kind: 'department', department: 'Packing' } }, { kind: 'question' }, { title: '' }].map((m): [Body, Body] => [article(), m]),
      ...[{ summary: 'Another line' }, { url: 'https://other.example/' }].map((m): [Body, Body] => [link(), m]),
      [article({ audience: { kind: 'department', department: 'Packing' } }), { audience: { kind: 'department', department: 'Dispatch' } }],
    ];
    const all = play(other.flatMap(([first, m], i) => [create({ ...first, request_id: `req-ac7-other-${i}` }), create({ ...first, ...m, request_id: `req-ac7-other-${i}` })]));
    other.forEach(([, m], i) => {
      const [first, second] = [all[i * 2]!, all[i * 2 + 1]!];
      expect([statusOf(first), statusOf(second)], JSON.stringify(m)).toEqual([201, 409]);
      expect(bodyOf(second), JSON.stringify(m)).toEqual({ error: 'REQUEST_USED', id: id0(first) });
    });
    always(all);
  });
  test('two at the same moment: one item and no STALE_VERSION', () => {
    once();
    const mine = (more: Body = {}, s: Partial<Step> = {}) => create(article({ request_id: REQ, ...more }), WHO.hr, s);
    const [twin, differs, conflict] = [mine({}, { cross: mine() }), mine({ title: 'Edited' }, { cross: mine() }), mine({}, { cross: mine(), fail: { op: 'TransactWriteItems', reasons: ['TransactionConflict', 'TransactionConflict'] } })].map((s) => play([s])[0]!) as [Played, Played, Played];
    expect([statusOf(twin.crossed!), statusOf(twin)]).toEqual([201, 200]);
    expect(bodyOf(twin)).toEqual(bodyOf(twin.crossed!));
    expect([statusOf(differs.crossed!), statusOf(differs)]).toEqual([201, 409]);
    expect(bodyOf(differs)).toEqual({ error: 'REQUEST_USED', id: id0(differs.crossed) });
    expect([statusOf(conflict.crossed!), statusOf(conflict)]).toEqual([201, 200]);
    for (const x of [twin, differs, conflict]) expect(x.rows.filter((y) => y.sk.startsWith('ITEM#') || y.sk.startsWith('V#')).map((y) => y['title'])).toEqual(['How we book leave', 'How we book leave']);
    always([twin, differs, conflict]);
  });
  test('a conflict with nothing landed yet, and a failed transaction: a fault, never a 409, and neither row is there', () => {
    once();
    const r = play([create(article(), WHO.hr, { fail: { op: 'TransactWriteItems', reasons: ['TransactionConflict', 'None'] } }), create(article(), WHO.hr, { fail: { op: 'TransactWriteItems' } })]);
    expect(r.map((x) => Boolean(x.threw)), JSON.stringify(statuses(r))).toEqual([true, true]);
    expect(r[1]!.rows.filter((x) => /^(ITEM|V)#/.test(x.sk))).toEqual([]);
  });
  test('another HR person, and company B, with the same request: their own item, and no sight of the first', () => {
    once();
    const people = [WHO.hr, WHO.hr2, WHO.hrB, WHO.hrTwin];
    const r = play(people.map((p, i) => create(article({ request_id: REQ, title: `Title ${i}`, words: `Words ${i}` }), p)));
    expect(statuses(r)).toEqual([201, 201, 201, 201]);
    expect(new Set(r.map(id0)).size, 'four ids').toBe(4);
    r.forEach((x, i) => expect(bodyOf(x)).toMatchObject({ title: `Title ${i}`, words: `Words ${i}` }));
    expect([itemRow(r[3]!, id0(r[2]), B).tenant_id, itemRow(r[3]!, id0(r[3]), B).tenant_id]).toEqual([B, B]);
    expect(r[3]!.rows.filter((x) => x.sk.startsWith('ITEM#') && x.pk.includes(A))).toHaveLength(2);
    always(r);
  });
});

// ---------------------------------------------------------------- AC-8

const long = (k: number, c = 'a') => c.repeat(k);
type Rule = [what: string, base: (more?: Body) => Body, more: Body, field: string, codes: string[]];
const WRONG_TYPE = ['INVALID', 'REQUIRED'];
const RULES: Rule[] = [
  ...[[article, 'an article'], [faq, 'a question'], [link, 'a link']].flatMap(([b, n]): Rule[] => {
    const f = b as Rule[1];
    return [
      [`${String(n)}: no title`, f, { title: undefined }, 'title', ['REQUIRED']], [`${String(n)}: an empty title`, f, { title: '' }, 'title', ['REQUIRED']], [`${String(n)}: a title of spaces`, f, { title: ' \n ' }, 'title', ['REQUIRED']],
      [`${String(n)}: a title of 201`, f, { title: long(201) }, 'title', ['TOO_LONG']], [`${String(n)}: a title that is a number`, f, { title: 7 }, 'title', WRONG_TYPE], [`${String(n)}: a title that is a list`, f, { title: ['x'] }, 'title', WRONG_TYPE],
      [`${String(n)}: no topic`, f, { topic_id: undefined }, 'topic_id', ['REQUIRED']], [`${String(n)}: an unknown topic`, f, { topic_id: 'nope' }, 'topic_id', ['INVALID']], [`${String(n)}: "private"`, f, { topic_id: 'private' }, 'topic_id', ['INVALID']],
      [`${String(n)}: a hidden topic`, f, { topic_id: 't-old' }, 'topic_id', ['INVALID']], [`${String(n)}: a topic that is a list`, f, { topic_id: ['pay'] }, 'topic_id', WRONG_TYPE],
      [`${String(n)}: no "who"`, f, { audience: undefined }, 'audience', ['REQUIRED']],
    ];
  }),
  ...[article, faq].flatMap((f): Rule[] => [
    ['no words', f, { words: undefined }, 'words', ['REQUIRED']], ['words of spaces', f, { words: ' \n\n ' }, 'words', ['REQUIRED']], ['words of 20,001', f, { words: long(20_001) }, 'words', ['TOO_LONG']], ['words that are an object', f, { words: { a: 1 } }, 'words', WRONG_TYPE],
    ['a line on an article or question', f, { summary: 'A line' }, 'summary', ['INVALID']], ['a link on an article or question', f, { url: 'https://a.example/' }, 'url', ['INVALID']],
  ]),
  ['words on a link', link, { words: 'Some words' }, 'words', ['INVALID']],
  ['no line', link, { summary: undefined }, 'summary', ['REQUIRED']], ['a line of spaces', link, { summary: '  ' }, 'summary', ['REQUIRED']], ['a line of 201', link, { summary: long(201) }, 'summary', ['TOO_LONG']], ['a line of two lines', link, { summary: 'One\ntwo' }, 'summary', ['INVALID']], ['a line that is a number', link, { summary: 4 }, 'summary', WRONG_TYPE],
  ['no link', link, { url: undefined }, 'url', ['REQUIRED']], ['a link of 2,001', link, { url: `https://a.example/${long(1983)}` }, 'url', ['TOO_LONG']], ['a link that is a list', link, { url: ['https://a.example/'] }, 'url', WRONG_TYPE],
  ...['http://a.example/', 'javascript:alert(1)', 'data:text/html,hi', 'file:///etc/passwd', 'ftp://a.example/', '//a.example/', 'a.example', 'https://', 'https:// a.example/', 'https://me@a.example/', 'https://me:secret@a.example/', ' javascript:alert(1)//https://', 'https://a b.example/'].map((url): Rule => [`the link "${url}"`, link, { url }, 'url', ['INVALID']]),
  ...[null, 'all', [], {}, { kind: 'everyone' }, { kind: 'managers' }, { kind: 'all', department: 'Packing' }, { kind: 'hr', department: 'Packing' }, { kind: 'all', extra: 1 }, { kind: 'department' }, { kind: 'department', department: '' }, { kind: 'department', department: 5 }, { kind: 'department', department: ['Packing'] }, { kind: 'department', department: 'Packing', also: 'Dispatch' }, { department: 'Packing' }]
    .map((audience): Rule => [`"who" as ${JSON.stringify(audience)}`, article, { audience }, 'audience', WRONG_TYPE]),
  ['a department of 121', article, { audience: { kind: 'department', department: long(121) } }, 'audience', ['TOO_LONG', 'INVALID']],
  ['no review day', article, { review_on: undefined }, 'review_on', ['REQUIRED']],
  ...['2027-02-30', '2027-13-01', '2027-1-9', '09-01-2028', 'tomorrow', '2027-06-01T00:00:00Z', TODAY, '2027-01-07', '2030-01-09', '9999-01-01'].map((review_on): Rule => [`the review day ${review_on}`, article, { review_on }, 'review_on', ['INVALID']]),
  ['a review day that is a number', article, { review_on: 20270601 }, 'review_on', WRONG_TYPE],
];
function judge(r: Played, [what, , , field, codes]: Rule): string[] {
  const b = bodyOf(r);
  const p = b?.problems?.[0];
  return statusOf(r) === 400 && b.error === 'INVALID_ITEM' && b.problems.length === 1 && p.field === field && codes.includes(p.code) && !writes(r).length ? [] : [`${what}: ${statusOf(r)} ${JSON.stringify(b).slice(0, 200)}`];
}

test.describe('AC-8: what is refused', () => {
  test('every rule, on a first save: its field and its code, and nothing written', () => {
    once();
    const r = play(RULES.map(([, base, more]) => ({ ...create(base(more)), quiet: true })));
    expect(RULES.flatMap((rule, i) => judge(r[i]!, rule))).toEqual([]);
    always(r);
  });
  test('every rule, on a change', () => {
    once();
    const kinds = { article: made({ id: 'i-article', state: 'DRAFT' }), question: made({ id: 'i-question', state: 'DRAFT', kind: 'question' }), link: made({ id: 'i-link', state: 'DRAFT', kind: 'link' }) };
    const r = play(RULES.map(([, base, more]) => ({ ...put(`i-${String(base()['kind'])}`, 1, base(more)), quiet: true })), [...DESK, ...Object.values(kinds).flat()]);
    expect(RULES.flatMap((rule, i) => judge(r[i]!, rule))).toEqual([]);
  });
  test('the kind: one of three, and it never changes', () => {
    once();
    const desk = [...DESK, ...made({ id: 'i-1', state: 'DRAFT' })];
    // child lock nh-461.2 (30 Dec 2026, NH-463 HD-06): 'document' is a kind once documents are built, so a new one is no longer refused for its kind
    // (nh-463.spec.ts AC-9 holds what it needs); changing an article into a document below is still refused.
    const bad = [undefined, null, '', 'file', 'Article', 3, ['article']];
    const r = play([...bad.map((kind) => create(article({ kind }))), ...['question', 'document', undefined].map((kind) => put('i-1', 1, article({ kind })))], desk);
    r.forEach((x, i) => { expect(statusOf(x), String(i)).toBe(400); expect(bodyOf(x).error).toBe('INVALID_ITEM'); expect(bodyOf(x).problems.map((p: { field: string }) => p.field), String(i)).toContain('kind'); });
    expect(bodyOf(r[bad.length]!).problems).toEqual([{ field: 'kind', code: 'INVALID' }]);
    expect(bodyOf(r[0]!).problems).toContainEqual({ field: 'kind', code: 'REQUIRED' });
    always(r);
  });
  test('several wrong fields: each one is named', () => {
    once();
    const [r, empty] = play([create(link({ title: '', summary: long(201), url: 'http://a.example', review_on: TODAY })), create({})]) as [Played, Played];
    const seen = (x: Played) => bodyOf(x).problems.map((p: { field: string; code: string }) => `${p.field} ${p.code}`).sort();
    expect(seen(r)).toEqual(['review_on INVALID', 'summary TOO_LONG', 'title REQUIRED', 'url INVALID']);
    expect(seen(empty)).toEqual(expect.arrayContaining(['audience REQUIRED', 'kind REQUIRED', 'review_on REQUIRED', 'title REQUIRED', 'topic_id REQUIRED']));
  });
  test('the longest and shortest that fit are taken, and spaces around are taken off', () => {
    once();
    const good: Body[] = [
      article({ title: ` ${long(200)} `, words: long(20_000), review_on: TOMORROW }), article({ title: 'x', words: 'y', review_on: '2030-01-08' }), article({ audience: { kind: 'department', department: long(120) } }),
      link({ summary: long(200), url: `https://a.example/${long(1982)}` }), article({ words: 'Line one\n\n  indented\ttab\nLine <b>four</b> & "five"' }), article({ something: 'else', and: { more: 1 } }),
    ];
    const r = play(good.map((b) => create(b)));
    expect(statuses(r)).toEqual(good.map(() => 201));
    expect(bodyOf(r[0]!).title).toBe(long(200));
    expect(bodyOf(r[4]!).words).toBe(good[4]!['words']);
    expect(JSON.stringify([r[5]!.value.body, itemRow(r[5]!, id0(r[5])), versionRows(r[5]!, id0(r[5]))]), 'an unknown field is ignored').not.toContain('something');
  });
  test('the review day is South African: today there is refused, tomorrow there is taken', () => {
    once();
    const late = { now: '2027-01-08T22:30:00.000Z' }; // already 9 January in South Africa
    const r = play([create(article({ review_on: TOMORROW }), WHO.hr, late), create(article({ review_on: '2027-01-10' })), create(article({ review_on: '2030-01-09' })), create(article({ review_on: '2030-01-10' }))]);
    expect(statuses(r)).toEqual([400, 201, 201, 400]);
  });
  test('publishing checks the review day again', () => {
    once();
    const { r } = story(create(article({ request_id: 'req-ac8-0001', review_on: '2027-02-01' })), (i) => [publish(i, 1, WHO.hr, { now: '2027-01-31T22:30:00.000Z' }), publish(i, 1, WHO.hr, { now: '2027-01-31T21:30:00.000Z' }), publish(i, 1, WHO.hr, { now: '2027-03-01T08:00:00.000Z' })]);
    expect(statuses(r)).toEqual([201, 400, 200, 400]);
    for (const x of [r[1]!, r[3]!]) expect(bodyOf(x)).toEqual({ error: 'INVALID_ITEM', problems: [{ field: 'review_on', code: 'INVALID' }] });
    always(r);
  });
  test('topics: the company\'s own setting decides; a hidden one only stays where it already is; the standard ones when nothing is saved', () => {
    once();
    const desk = [...DESK, ...made({ id: 'i-old', state: 'DRAFT', topic: 't-old' }), ...made({ id: 'i-pay', state: 'DRAFT' })];
    const r = play([put('i-old', 1, article({ topic_id: 't-old' })), put('i-pay', 1, article({ topic_id: 't-old' })), create(article({ topic_id: 't-only-a' })), create(article({ topic_id: 't-only-a' }), WHO.hrB), put('i-old', 2, article({ topic_id: 'pay' })), put('i-old', 3, article({ topic_id: 't-old' }))], desk);
    expect(statuses(r)).toEqual([200, 400, 201, 400, 200, 400]);
    for (const i of [1, 3, 5]) expect(bodyOf(r[i]!).problems).toEqual([{ field: 'topic_id', code: 'INVALID' }]);
    const std = play([create(article({ topic_id: 'benefits' })), create(article({ topic_id: 't-only-a' }))], DESK.filter((x) => !x.sk.startsWith('TOPICS')));
    expect(statuses(std)).toEqual([201, 400]);
    always([...r, ...std]);
  });
  test('request_id and version: missing or the wrong shape', () => {
    once();
    const ids = [undefined, null, '', 'short77', long(65), 'has space', 'has#hash', 'é-letters', 12345678, ['req-0000']];
    const nums = [undefined, null, '1', 0, -1, 1.5, true, [1], 'x'];
    const desk = [...DESK, ...made({ id: 'i-1' })];
    const r = play([...ids.map((request_id) => create(article({ request_id }))), ...nums.flatMap((v) => [put('i-1', v, article()), publish('i-1', v), unpublish('i-1', v)])], desk);
    r.forEach((x, i) => { expect([statusOf(x), bodyOf(x)], `number ${i}`).toEqual([400, { error: 'INVALID_FIELD', field: i < ids.length ? 'request_id' : 'version' }]); });
    always(r);
    expect(statuses(play([create(article({ request_id: long(8) })), create(article({ request_id: `A-z_9${long(59)}` })), publish('i-1', 1, WHO.hr, {}, { body: { version: 1 } }), unpublish('i-1', 1, WHO.hr, {}, { body: { version: 1, request_id: 9 } })], desk)), 'the edges; publish and take off do not need a request_id').toEqual([201, 201, 200, 200]);
  });
  test('a body that is not a JSON object counts as an empty one', () => {
    once();
    const desk = [...DESK, ...made({ id: 'i-1' })];
    const bodies = [undefined, '', 'not json', '{', '[]', '[{"version":1}]', '"text"', '5', 'null', 'true'];
    const r = play(bodies.flatMap((b) => [raw(CREATE, WHO.hr, 'i-1', b), raw(PUT, WHO.hr, 'i-1', b), raw(PUBLISH, WHO.hr, 'i-1', b), raw(UNPUBLISH, WHO.hr, 'i-1', b)]), desk);
    r.forEach((x, i) => expect([statusOf(x), bodyOf(x)], `body ${String(bodies[Math.floor(i / 4)])}, call ${i % 4}`).toEqual([400, { error: 'INVALID_FIELD', field: i % 4 ? 'version' : 'request_id' }]));
    always(r);
  });
  test('a `next` that is not a version number is refused and is never a raw key', () => {
    once();
    const key = JSON.stringify({ pk: { S: `TENANT#${B}#ITEM#i-1` }, sk: { S: 'V#0002' } });
    const bad = ['abc', '0', '-1', '1.5', '1e2', ' 2', 'V#0002', key, Buffer.from(key).toString('base64url')];
    const r = play(bad.map((next) => versions('i-1', { next })), [...DESK, ...made({ id: 'i-1' })]);
    r.forEach((x, i) => expect([statusOf(x), bodyOf(x)], bad[i]).toEqual([400, { error: 'BAD_QUERY' }]));
    always(r);
  });
  test('a company, state, maker, confirmer or number of the server\'s own in the body changes nothing', () => {
    once();
    const lies = { tenant_id: B, tenantId: B, company: B, state: 'PUBLISHED', published_version: 1, confirmed_at: NOW, confirmed_by: 'sub-emp-a', confirmed_by_name: 'Somebody Else', created_by: 'sub-emp-a', changed_by: 'sub-emp-a', saved_by: 'sub-emp-a', id: 'itm_mine', item_id: 'itm_mine', rev: 40, searchable: false, words_bytes: 1, pk: 'x', sk: 'y', given_name: 'Somebody' };
    const clean = play([create(article({ request_id: 'req-ac8-lies' }))])[0]!;
    const id = id0(clean);
    const honest = play([create(article({ request_id: 'req-ac8-lies' })), put(id, 1, article({ title: 'Two' })), publish(id, 2), unpublish(id, 2)]);
    const lying = play([
      create({ ...article({ request_id: 'req-ac8-lies' }), ...lies, version: 7 }), put(id, 1, { ...article({ title: 'Two' }), ...lies }), publish(id, 2, WHO.hr, {}, { body: { ...lies, version: 2 } }), unpublish(id, 2, WHO.hr, {}, { body: { ...lies, version: 2 } }),
    ]);
    expect(statuses(honest)).toEqual([201, 200, 200, 200]);
    honest.forEach((x, i) => { expect(statusOf(lying[i]!)).toBe(statusOf(x)); expect(bodyOf(lying[i]!)).toEqual(bodyOf(x)); expect(lying[i]!.rows, `the rows after call ${i + 1}`).toEqual(x.rows); });
  });
});

test('Saving the same content again writes nothing, and the review day alone counts as a change', () => {
  once();
  const { id, r } = story(create(article({ request_id: 'req-same-0001' })), (i) => [put(i, 1, article({ title: ' How we book leave ' })), publish(i, 1), put(i, 1, article()), put(i, 1, article({ review_on: '2027-05-05' }))]);
  expect(statuses(r)).toEqual([201, 200, 200, 200, 200]);
  expect(r.map((x) => okWrites(x).length)).toEqual([1, 0, 1, 0, 1]);
  expect(r.map((x) => bodyOf(x).version)).toEqual([1, 1, 1, 1, 2]);
  expect(r.map((x) => itemRow(x, id).rev)).toEqual([1, 1, 2, 2, 3]);
  expect(bodyOf(r[4]!).review_on).toBe('2027-05-05');
  expect(itemRow(r[4]!, id).review_on, 'staff\'s row keeps the published day').toBe(IN_A_YEAR);
});

test('Saving a change to one field alone is a change, for every field', () => {
  once();
  const packing = { kind: 'department', department: 'Packing' };
  const cases: [Body, Body][] = [
    ...[{ title: 'Another title' }, { words: 'Other words' }, { topic_id: 'pay' }, { audience: { kind: 'hr' } }, { review_on: '2027-05-05' }].map((m): [Body, Body] => [article(), m]),
    [article({ audience: packing }), { audience: { kind: 'department', department: 'Dispatch' } }],
    ...[{ summary: 'Another line' }, { url: 'https://other.example/' }].map((m): [Body, Body] => [link(), m]),
  ];
  for (const [first, m] of cases) {
    const { id, r } = story(create({ ...first, request_id: 'req-one-field-1' }), (i) => [put(i, 1, { ...first, ...m }), get(i)]);
    expect(statuses(r), JSON.stringify(m)).toEqual([201, 200, 200]);
    expect([bodyOf(r[1]!).version, versionRows(r[1]!, id).length], JSON.stringify(m)).toEqual([2, 2]);
    expect(bodyOf(r[2]!), JSON.stringify(m)).toMatchObject(m);
  }
});

// ---------------------------------------------------------------- AC-9 to AC-11

const day = (d: number, h = 8) => `2027-01-0${d}T${String(h).padStart(2, '0')}:00:00.000Z`;
/** Fourteen items: nine published (two of them due), three drafts, two taken off. */
const LIBRARY = [
  { id: 'a01', kind: 'question', title: 'Payday', words: 'Money on the 25th', changed: day(1), review: TODAY },
  { id: 'a02', kind: 'article', title: 'Leave rules', words: 'Ask the manager for Leave', topic: 'leave', changed: day(2), review: '2027-01-07' },
  { id: 'a03', kind: 'article', title: 'Overtime', words: 'Paid at one and a half', changed: day(3), review: TOMORROW },
  { id: 'a04', kind: 'link', title: 'Fund site', summary: 'Balance and Forms', url: 'https://fund.example/manager', changed: day(4) },
  { id: 'a05', kind: 'link', title: 'Clinic', summary: 'Book a visit', topic: 'leave', changed: day(5) },
  { id: 'a06', kind: 'question', title: 'Payslips', words: 'In the app', changed: day(6) },
  { id: 'a07', kind: 'article', title: 'Big one', words: 'Too much for the MANAGER search', searchable: false, changed: day(7) },
  { id: 'a08', kind: 'question', title: 'Old payslips', words: 'Ask payroll', topic: 't-old', changed: day(1, 9) },
  { id: 'a09', kind: 'question', title: 'Sick notes', words: 'After two days', topic: 'leave', changed: day(2, 9) },
  { id: 'd01', kind: 'article', state: 'DRAFT', title: 'Draft one', words: 'Secret manager plans', changed: day(3, 9), review: '2027-01-02' },
  { id: 'd02', kind: 'question', state: 'DRAFT', title: 'Draft two', words: 'Nothing', topic: 'leave', changed: day(4, 9) },
  { id: 'd03', kind: 'link', state: 'DRAFT', title: 'Draft link', summary: 'Later', changed: day(5, 9) },
  { id: 'o01', kind: 'article', state: 'OFF', title: 'Taken off', words: 'Was for the manager', changed: day(6, 9), review: '2027-01-02' },
  { id: 'o02', kind: 'question', state: 'OFF', title: 'Taken off too', words: 'Was here', changed: day(7, 9) },
];
const SHELF: Row[] = [...DESK, ...LIBRARY.flatMap((x) => made(x)), ...made({ id: 'a01', tenant: B, title: 'Payday at B', words: 'B says manager' }), ...made({ id: 'bbb', tenant: B, state: 'DRAFT', words: 'manager' })];
const idsOf = (r: Played): string[] => bodyOf(r).items.map((x: { id: string }) => x.id);
const NEWEST = [...LIBRARY].sort((a, b) => (a.changed < b.changed ? 1 : -1)).map((x) => x.id);
const only = (f: (x: (typeof LIBRARY)[number] & { state?: string }) => boolean) => NEWEST.filter((i) => f(LIBRARY.find((x) => x.id === i)!));

test.describe('AC-9: the list', () => {
  test('newest change first, 8 a page, counts by kind, and totals of the whole library', () => {
    once();
    const r = play([list(), list({ page: '1' }), list({ page: '2' }), list({ page: '3' }), list({ page: '400' })], SHELF);
    expect(statuses(r)).toEqual([200, 200, 200, 200, 200]);
    expect(r.map(idsOf)).toEqual([NEWEST.slice(0, 8), NEWEST.slice(0, 8), NEWEST.slice(8), NEWEST.slice(8), NEWEST.slice(8)]);
    expect(r.map((x) => [bodyOf(x).page, bodyOf(x).total, bodyOf(x).page_size])).toEqual([[1, 14, 8], [1, 14, 8], [2, 14, 8], [2, 14, 8], [2, 14, 8]]);
    expect(bodyOf(r[0]!)).toMatchObject({ counts: { all: 14, question: 6, article: 5, document: 0, link: 3 }, published: 9, drafts: 5 });
    expect(r[0]!.calls.filter((c) => c.op === 'Query' && JSON.stringify(c.input).includes('#ITEMS')).map((c) => c.input.ConsistentRead), 'a new save shows at once').toEqual([true]);
    expect(r[0]!.calls.filter((c) => /#SEARCH"|#ITEM#/.test(JSON.stringify(c.input))), 'no text is read when nothing is typed').toEqual([]);
    always(r);
  });
  test('a row carries what staff can find, whether it is due, and never the text', () => {
    once();
    const all = play([list(), list({ page: '2' })], SHELF).flatMap((x) => bodyOf(x).items);
    const row = (id: string) => all.find((x: { id: string }) => x.id === id);
    expect(row('a04')).toMatchObject({ id: 'a04', kind: 'link', title: 'Fund site', summary: 'Balance and Forms', url: 'https://fund.example/manager', topic_id: 'pay', audience: { kind: 'all' }, review_on: IN_A_YEAR, state: 'PUBLISHED', version: 1, published_version: 1, confirmed_at: day(4), confirmed_by_name: 'Naledi Khoza', searchable: true, due: false });
    expect(row('d01')).toMatchObject({ state: 'DRAFT', published_version: null, confirmed_at: null, confirmed_by_name: null, due: false });
    expect(row('a07').searchable).toBe(false);
    expect(all.filter((x: object) => 'words' in x)).toEqual([]);
    expect(all.filter((x: { due: boolean }) => x.due).map((x: { id: string }) => x.id).sort(), 'due: published, and today or earlier').toEqual(['a01', 'a02']);
  });
  test('each filter, and two or three together', () => {
    once();
    const cases: [Record<string, string>, string[]][] = [
      [{ kind: 'question' }, only((x) => x.kind === 'question')], [{ kind: 'article' }, only((x) => x.kind === 'article')], [{ kind: 'link' }, only((x) => x.kind === 'link')], [{ kind: 'document' }, []],
      [{ topic: 'leave' }, only((x) => x.topic === 'leave')], [{ topic: 't-old' }, ['a08']],
      [{ state: 'published', page: '2' }, only((x) => !x.state).slice(8)], [{ state: 'draft' }, only((x) => Boolean(x.state))], [{ state: 'due' }, ['a02', 'a01']],
      [{ state: 'published', kind: 'article' }, only((x) => !x.state && x.kind === 'article')], [{ topic: 'leave', kind: 'question', state: 'draft' }, ['d02']], [{ q: 'manager', state: 'draft', kind: 'article' }, ['o01', 'd01']], [{ topic: 'nothing-has-it' }, []],
    ];
    const r = play(cases.map(([q]) => list(q)), SHELF);
    cases.forEach(([q, want], i) => expect([statusOf(r[i]!), idsOf(r[i]!)], JSON.stringify(q)).toEqual([200, want]));
    expect(bodyOf(r[4]!).counts, 'the counts follow the topic').toEqual({ all: 4, question: 2, article: 1, document: 0, link: 1 });
    expect(bodyOf(r[9]!), 'the counts do not follow the kind; the totals follow nothing').toMatchObject({ total: 3, counts: { all: 9, question: 4, article: 3, document: 0, link: 2 }, published: 9, drafts: 5 });
    expect(bodyOf(r[11]!), 'the counts follow the search and the state').toMatchObject({ total: 2, counts: { all: 2, article: 2, question: 0, link: 0 } });
    always(r);
  });
  test('"due" turns at midnight in South Africa', () => {
    once();
    const r = play([list({ state: 'due' }, WHO.hr, { now: '2027-01-08T21:59:00.000Z' }), list({ state: 'due' }, WHO.hr, { now: '2027-01-08T22:01:00.000Z' })], SHELF);
    expect(r.map(idsOf)).toEqual([['a02', 'a01'], ['a03', 'a02', 'a01']]);
    expect(bodyOf(r[1]!).items.map((x: { due: boolean }) => x.due)).toEqual([true, true, true]);
  });
  test('search: every word, any case, in the title, the line or the text', () => {
    once();
    const cases: [string, string[]][] = [
      ['manager', ['o01', 'a07', 'd01', 'a02']], ['MANAGER leave', ['a02']], ['payslips', ['a06', 'a08']], ['pay 25TH', ['a01']], ['balance forms', ['a04']], ['  ask  ', ['a02', 'a08']], ['zebra', []], ['manager zebra', []], ['later', ['d03']], ['', NEWEST.slice(0, 8)],
    ];
    const r = play([...cases.map(([q]) => list({ q })), list({ q: long(100) }), list({ q: long(101) })], SHELF);
    cases.forEach(([q, want], i) => expect([statusOf(r[i]!), idsOf(r[i]!)], `"${q}"`).toEqual([200, q === 'manager' ? only((x) => want.includes(x.id)) : want]));
    expect([statusOf(r.at(-2)!), idsOf(r.at(-2)!), statusOf(r.at(-1)!), bodyOf(r.at(-1)!)]).toEqual([200, [], 400, { error: 'BAD_QUERY' }]);
    always(r, ['zebra']);
  });
  test('search never finds an unpublished change to a live answer, and finds the text it still shows', () => {
    once();
    const { r } = story(create(article({ request_id: 'req-ac9-0001', title: 'Rule', words: 'Aardvark' })), (i) => [
      publish(i, 1), put(i, 1, article({ title: 'Rule two', words: 'Buffalo' })), list({ q: 'buffalo' }), list({ q: 'two' }), list({ q: 'aardvark' }), unpublish(i, 2), list({ q: 'buffalo' }), list({ q: 'aardvark' }),
    ]);
    expect([3, 4, 5, 7, 8].map((i) => bodyOf(r[i]!).total)).toEqual([0, 0, 1, 1, 0]);
    const over = [...DESK, ...made({ id: 'i-over', words: 'Aardvark', searchable: false })];
    const o = play([put('i-over', 1, article({ words: 'Buffalo' })), list({ q: 'aardvark' }), list({ q: 'buffalo' })], over);
    expect([1, 2].map((i) => bodyOf(o[i]!).total), 'over the limit: read from the published version').toEqual([1, 0]);
  });
  test('texts are read at most ten at a time', () => {
    once();
    const many = [...DESK, ...Array.from({ length: 45 }, (_x, i) => made({ id: `m${i}`, state: i % 2 ? 'DRAFT' : 'PUBLISHED', words: 'needle' })).flat()];
    const [r] = play([list({ q: 'needle' })], many) as [Played];
    expect(bodyOf(r).total).toBe(45);
    expect(r.mostReads).toBeLessThanOrEqual(10);
  });
  test('a library longer than one database page is read to the end', () => {
    once();
    const r = play([list({}, WHO.hr, { pageSize: 3 }), list({ q: 'manager' }, WHO.hr, { pageSize: 3 }), list({ state: 'draft' }, WHO.hr, { pageSize: 1 })], SHELF);
    expect(r.map((x) => bodyOf(x).total)).toEqual([14, 4, 5]);
    expect(bodyOf(r[0]!)).toMatchObject({ published: 9, drafts: 5 });
    always(r);
  });
  test('a filter that is not one of the choices', () => {
    once();
    const bad: Record<string, string>[] = [{ kind: 'file' }, { kind: 'Article' }, { state: 'off' }, { state: 'PUBLISHED' }, { state: 'constructor' }, { page: '0' }, { page: '-1' }, { page: 'two' }, { page: '1.5' }];
    const r = play(bad.map((q) => list(q)), SHELF);
    r.forEach((x, i) => expect([statusOf(x), bodyOf(x)], JSON.stringify(bad[i])).toEqual([400, { error: 'BAD_QUERY' }]));
  });
  test('an empty library', () => {
    once();
    const [r] = play([list()]) as [Played];
    expect(bodyOf(r)).toEqual({ items: [], total: 0, page: 1, page_size: 8, counts: { all: 0, question: 0, article: 0, document: 0, link: 0 }, published: 0, drafts: 0 });
  });
});

test.describe('AC-10: older versions', () => {
  test('three saves, newest first; later saves, publishing and taking off change none of their content', () => {
    once();
    const texts = ['One\nline', 'Two', 'Three'];
    const clock = (h: number) => `2027-01-08T${String(h).padStart(2, '0')}:30:00.000Z`;
    const { id, r } = story(create(article({ request_id: 'req-ac10-0001', words: texts[0] })), (i) => [
      put(i, 1, article({ words: texts[1] }), WHO.hr, { now: clock(9) }), publish(i, 2, WHO.hr, { now: clock(10) }), put(i, 2, article({ words: texts[2], audience: { kind: 'hr' } }), WHO.hr, { now: clock(11) }), versions(i), unpublish(i, 3, WHO.hr, { now: clock(12) }), versions(i),
    ]);
    expect(statuses(r)).toEqual([201, 200, 200, 200, 200, 200, 200]);
    const seen = bodyOf(r[4]!).versions;
    expect(seen.map((v: { version: number }) => v.version)).toEqual([3, 2, 1]);
    expect(seen.map((v: { words: string }) => v.words)).toEqual([...texts].reverse());
    expect(seen.map((v: { published_at: string | null }) => v.published_at)).toEqual([null, clock(10), null]);
    expect(seen.map((v: { saved_at: string }) => v.saved_at), 'when each was saved, which publishing leaves alone').toEqual([clock(11), clock(9), NOW]);
    expect(seen[0]).toMatchObject({ ...content(article({ words: 'Three', audience: { kind: 'hr' } })), version: 3 });
    expect(bodyOf(r[6]!), 'after taking it off').toEqual(bodyOf(r[4]!));
    expect('next' in bodyOf(r[4]!)).toBe(false);
    expect(versionRows(r[3]!, id).slice(0, 1)).toEqual(versionRows(r[0]!, id));
    always(r);
  });
  test('fifty a page, and "older than this number" gives the rest', () => {
    once();
    const rows = made({ id: 'i-1' });
    const many = Array.from({ length: 120 }, (_x, i) => ({ ...rows[1]!, sk: `V#${String(i + 1).padStart(4, '0')}`, version: i + 1, words: `Text ${i + 1}` }) as Row);
    const desk = [...DESK, { ...rows[0]!, version: 120 } as Row, rows[2]!, ...many];
    for (const pageSize of [1000, 7]) {
      const got: number[] = [];
      let next: string | undefined;
      let pages = 0;
      do {
        const [r] = play([versions('i-1', next === undefined ? {} : { next }, WHO.hr, { pageSize })], desk) as [Played];
        const b = bodyOf(r);
        expect(statusOf(r)).toBe(200);
        expect(b.versions.length).toBeLessThanOrEqual(50);
        if (pageSize === 1000) expect(b.versions).toHaveLength(pages < 2 ? 50 : 20);
        for (const v of b.versions) { expect(v.words).toBe(`Text ${v.version}`); got.push(v.version); }
        next = b.next === undefined ? undefined : String(b.next);
        if (next !== undefined) expect(next, 'a version number').toMatch(/^\d+$/);
        pages += 1;
      } while (next !== undefined && pages < 30);
      expect(got, `database pages of ${pageSize}`).toEqual(Array.from({ length: 120 }, (_x, i) => 120 - i));
    }
    const [from51, from1] = play([versions('i-1', { next: '51' }), versions('i-1', { next: '1' })], desk) as [Played, Played];
    expect(bodyOf(from51).versions.map((v: { version: number }) => v.version)).toEqual(Array.from({ length: 50 }, (_x, i) => 50 - i));
    expect('next' in bodyOf(from51)).toBe(false);
    expect(bodyOf(from1).versions).toEqual([]);
  });
});

test.describe('AC-11: limits', () => {
  test('the thousandth item fits, the next does not; every state counts, company B\'s do not', () => {
    once();
    const some = (k: number, tenant = A) => Array.from({ length: k }, (_x, i) => made({ id: `x${i}`, tenant, state: ['DRAFT', 'OFF', 'PUBLISHED'][i % 3]! })[0]!);
    const r = play([create(article(), WHO.hr, { pageSize: 400 }), create(article(), WHO.hr, { pageSize: 400 }), create(article(), WHO.hrB)].map((s) => ({ ...s, quiet: true })), [...DESK, ...some(999), ...some(3, B)]);
    expect(statuses(r)).toEqual([201, 409, 201]);
    expect(bodyOf(r[1]!)).toEqual({ error: 'LIBRARY_FULL' });
    always(r);
  });
  const LIMIT = 3_145_728;
  const draft = made({ id: 'i-new', state: 'DRAFT', words: 'ééé four' }); // 8 characters, 11 bytes
  const full = (bytes: number, more: Row[] = []) => [...DESK, ...draft, ...made({ id: 'i-1', bytes: 3_000_000 }), ...made({ id: 'i-2', bytes: bytes - 3_000_000 }), ...more];
  test('exactly at the limit still fits; one byte over is published without its words in search', () => {
    once();
    const [fits] = play([publish('i-new', 1)], full(LIMIT - 11)) as [Played];
    expect([statusOf(fits), bodyOf(fits).searchable, itemRow(fits, 'i-new').searchable, itemRow(fits, 'i-new').words_bytes]).toEqual([200, true, true, 11]);
    expect(searchText(fits)).toContain('ééé four');
    const r = play([publish('i-new', 1), ...staff('i-new', WHO.emp), get('i-new'), unpublish('i-new', 1)], full(LIMIT - 10));
    expect([statusOf(r[0]!), bodyOf(r[0]!).state, bodyOf(r[0]!).searchable, itemRow(r[0]!, 'i-new').searchable]).toEqual([200, 'PUBLISHED', false, false]);
    expect(searchText(r[0]!)).not.toContain('four');
    expect(reach(r.slice(1, 4)), 'staff can still open it').toEqual(YES);
    expect(bodyOf(r[4]!)).toMatchObject({ searchable: false, words: 'ééé four' });
    expect([bodyOf(r[5]!).searchable, itemRow(r[5]!, 'i-new').searchable], 'taking it off sets it back').toEqual([true, true]);
    always([fits, ...r]);
  });
  test('only other live, searchable items of this company count', () => {
    once();
    const more = [...made({ id: 'i-over', bytes: 900_000, searchable: false }), ...made({ id: 'i-off', bytes: 900_000, state: 'OFF' }), ...made({ id: 'i-draft', bytes: 900_000, state: 'DRAFT' }), ...made({ id: 'i-b', bytes: 900_000, tenant: B })];
    const r = play([publish('i-new', 1), publish('i-new', 1)], full(LIMIT - 11, more));
    expect(r.map((x) => [statusOf(x), bodyOf(x).searchable]), 'and publishing it again does not count it twice').toEqual([[200, true], [200, true]]);
  });
});

// ---------------------------------------------------------------- AC-12 and AC-13

/** One good request of each of the seven calls on item i-1 (version 1, published). */
const each = (by: Parameters<typeof get>[1], more: Partial<Step> = {}, extraSend: Parameters<typeof get>[3] = {}): Step[] => {
  const lie = (extraSend.body ?? {}) as Body;
  return [
    list(extraSend.query ?? {}, by, more, { headers: extraSend.headers ?? {} }), create({ ...article({ request_id: requestId() }), ...lie }, by, more, { ...extraSend, body: { ...article({ request_id: requestId() }), ...lie } }), get('i-1', by, more, { ...extraSend, body: undefined }),
    put('i-1', 1, article(), by, more, { ...extraSend, body: { ...article({ title: 'Changed' }), ...lie, version: 1 } }), publish('i-1', 1, by, more, { ...extraSend, body: { ...lie, version: 1 } }), unpublish('i-1', 1, by, more, { ...extraSend, body: { ...lie, version: 1 } }), versions('i-1', extraSend.query ?? {}, by, more, { headers: extraSend.headers ?? {} }),
  ];
};
const NAMES_7 = SEVEN.map((c) => `${c.method} ${c.path}`);

test.describe('AC-12: who may call', () => {
  const desk = [...DESK, ...made({ id: 'i-1', title: 'Only at A', words: 'Marked words of A' }), ...made({ id: 'i-2', state: 'DRAFT', title: 'Draft at A', words: 'Marked draft of A' })];
  test('an employee, a manager, someone named for a topic and an Administrator who is not HR: 403 on all seven; HR may', () => {
    once();
    expect(NAMES_7, 'the seven').toEqual([LIST, CREATE, GET, PUT, PUBLISH, UNPUBLISH, VERSIONS].map((c) => `${c.method} ${c.path}`));
    for (const who of [WHO.emp, WHO.manager, WHO.named, WHO.admin]) {
      const r = play(each(who), desk);
      expect(statuses(r), who.name).toEqual([403, 403, 403, 403, 403, 403, 403]);
      expect(r.map((x) => String(x.value.body)).join(), who.name).not.toMatch(/Marked|Only at A/);
      expect(r.at(-1)!.rows).toEqual(play([list()], desk)[0]!.rows);
      always(r);
    }
    expect(statuses(play(each(WHO.hrAdmin), desk))).toEqual([200, 201, 200, 200, 409, 409, 200]);
  });
  test('company B: 404 on every call with an id, its own list only, and nothing it sends can name company A', () => {
    once();
    const plain = {};
    const lies = { body: { tenant_id: A, tenantId: A, tenant: A, company: A, company_id: A, pk: `TENANT#${A}#ITEMS` }, headers: { 'x-tenant-id': A, 'x-company-id': A, tenant_id: A, 'tenant-id': A, cookie: `tenant_id=${A}` }, query: { tenant_id: A, tenantId: A, company: A, tenant: A } };
    for (const by of [WHO.hrB, WHO.hrTwin]) {
      for (const send of [plain, lies]) {
        const r = play([...each(by, {}, send), list({ q: 'marked', ...(send as typeof lies).query }, by, {}, { headers: (send as typeof lies).headers ?? {} }), list({ page: '2' }, by)], desk);
        expect(statuses(r), send === lies ? 'with company A named everywhere' : 'plain').toEqual([200, 201, 404, 404, 404, 404, 404, 200, 200]);
        expect(bodyOf(r[0]!)).toMatchObject({ items: [], total: 0, published: 0, drafts: 0, counts: { all: 0 } });
        expect(bodyOf(r[7]!).total, 'a search').toBe(0);
        expect(bodyOf(r[8]!).items.map((x: { id: string }) => x.id)).toEqual([id0(r[1])]);
        expect(r.map((x) => String(x.value.body)).join()).not.toMatch(/Marked|Only at A|Draft at A/);
        const last = r.at(-1)!;
        expect(itemRow(last, id0(r[1]), B)?.tenant_id).toBe(B);
        const ofA = (x: Played) => x.rows.filter((y) => y.pk.includes(A));
        expect(ofA(last), 'company A\'s rows').toEqual(ofA(play([list()], desk)[0]!));
        expect(r.flatMap((x) => x.calls).filter((c) => JSON.stringify(c.input).includes(`TENANT#${A}#ITEM`)), 'no request for A\'s keys').toEqual([]);
        always(r);
      }
    }
  });
  test('the same item id in both companies: each reads, changes, publishes and takes off its own', () => {
    once();
    const both = [...desk, ...made({ id: 'i-1', tenant: B, title: 'Only at B', words: 'Marked words of B' })];
    const r = play([get('i-1', WHO.hrB), put('i-1', 1, article({ title: 'B changed' }), WHO.hrB), publish('i-1', 2, WHO.hrB), unpublish('i-1', 2, WHO.hrB), versions('i-1', {}, WHO.hrB), list({ q: 'marked' }, WHO.hrB), get('i-1')], both);
    expect(statuses(r)).toEqual([200, 200, 200, 200, 200, 200, 200]);
    expect(r.slice(0, 6).map((x) => x.value.body).join()).not.toMatch(/of A|at A/);
    expect(bodyOf(r[6]!)).toMatchObject({ title: 'Only at A', version: 1, state: 'PUBLISHED' });
    expect(r[6]!.rows.filter((x) => x.pk.includes(A))).toEqual(play([list()], both)[0]!.rows.filter((x) => x.pk.includes(A)));
  });
  test('a row in this company\'s place that says it is another company\'s is not shown', () => {
    once();
    const foreign = (id: string, which: (x: Row) => boolean) => made({ id, title: `T-${id}`, words: `Foreign ${id}` }).map((x) => (which(x) ? { ...x, tenant_id: B, title: 'Foreign title' } as Row : x));
    const odd = [...desk, ...foreign('i-item', (x) => x.sk.startsWith('ITEM#')), ...foreign('i-version', (x) => x.sk.startsWith('V#')), ...foreign('i-search', (x) => x.pk.endsWith('#SEARCH'))];
    const r = play([list(), list({ q: 'foreign' }), get('i-item'), get('i-version'), versions('i-version'), publish('i-version', 1), unpublish('i-version', 1)], odd);
    expect(idsOf(r[0]!).sort()).toEqual(['i-1', 'i-2', 'i-search', 'i-version']);
    expect(statusOf(r[2]!)).toBe(404);
    expect(r.map((x) => String(x.value?.body ?? '')).join()).not.toMatch(/Foreign (title|i-version|i-item)/);
    expect(bodyOf(r[1]!).items ?? [], 'the text of a foreign search row does not match').not.toContainEqual(expect.objectContaining({ id: 'i-search' }));
    expect([3, 5, 6].map((i) => statusOf(r[i]!)), 'a foreign version is never answered or published').not.toContain(200);
  });
  test('a paused company: it can read, and every write is refused', () => {
    once();
    const r = play(each(WHO.paused), desk);
    expect(statuses(r)).toEqual([200, 403, 200, 403, 403, 403, 200]);
    for (const x of r) expect(writes(x)).toEqual([]);
    expect(bodyOf(r[1]!)).toEqual({ error: 'Company paused' });
    always(r);
  });
});

test.describe('AC-13: a fault is a fault', () => {
  const withoutId = (b: any) => ({ ...b, id: undefined }); // each first save here has its own request
  const SECRET = 'Marked-461-secret';
  const desk = [...DESK, ...made({ id: 'i-1', title: `T ${SECRET}`, words: `W ${SECRET} inside` }), ...made({ id: 'i-2', state: 'DRAFT', words: `D ${SECRET} inside` }), ...made({ id: 'i-3', searchable: false, words: `O ${SECRET} inside` })];
  const CASES: [string, () => Step][] = [
    ['the list', () => list()], ['a search', () => list({ q: 'inside' })], ['a first save', () => create(article({ title: SECRET }))], ['a read', () => get('i-1')], ['a change', () => put('i-1', 1, article({ title: SECRET }))],
    ['publish', () => publish('i-1', 1)], ['take off', () => unpublish('i-1', 1)], ['versions', () => versions('i-1')],
  ];
  for (const [name, make] of CASES) {
    test(`${name}: any one read or write that fails, fails the call`, () => {
      once();
      // The healthy call runs second in its process, so an answer kept for a minute (the company's modules) is kept in every run below too.
      const healthy = play([list(), make()], desk)[1]!;
      expect([200, 201]).toContain(statusOf(healthy));
      const asked = healthy.calls.filter((c) => c.service === 'dynamodb');
      const faults: Step['fail'][] = asked.flatMap((c, i) => {
        const skip = asked.slice(0, i).filter((x) => x.op === c.op).length;
        return [{ op: c.op, skip, secret: SECRET }, { op: c.op, skip, secret: SECRET, name: 'ProvisionedThroughputExceededException' }];
      });
      expect(faults.length).toBeGreaterThan(1);
      const r = play([list(), ...faults.map((fail) => ({ ...make(), fail }))], desk).slice(1);
      r.forEach((x, i) => {
        const why = `${faults[i]!.op} number ${faults[i]!.skip! + 1} fails with ${faults[i]!.name ?? 'InternalServerError'}`;
        expect(x.calls.some((c) => c.error === (faults[i]!.name ?? 'InternalServerError')), `${why}: it was reached`).toBe(true);
        expect(x.threw ? 'threw' : `${statusOf(x)} ${String(x.value?.body).slice(0, 150)}`, why).toBe('threw');
        expect(x.lines, `${why}: one line`).toHaveLength(1);
        expect(x.lines[0]!.level, why).toBe('error');
        expect(x.lines[0]!.text, why).not.toMatch(new RegExp(`${SECRET}|sub-hr-a|Naledi|on purpose`));
        expect(okWrites(x), why).toEqual([]);
      });
      expect(r.at(-1)!.rows, 'nothing changed').toEqual(play([list()], desk)[0]!.rows);
      // Only that one read or write fails and the ones after it work: the call fails, or answers exactly what the healthy one did. Never less.
      const lone = faults.filter((f) => !f!.name).map((fail) => ({ fail: { ...fail!, once: true } }));
      lone.forEach(({ fail }) => {
        const x = play([list(), { ...make(), fail }], desk)[1]!;
        const why = `only ${fail.op} number ${fail.skip! + 1} fails`;
        expect(x.calls.some((c) => c.error === 'InternalServerError'), `${why}: it was reached`).toBe(true);
        if (!x.threw) expect([statusOf(x), withoutId(bodyOf(x))], why).toEqual([statusOf(healthy), withoutId(bodyOf(healthy))]);
      });
    });
  }
  test('a transaction cancelled for another reason is thrown, never a 409 and never a repeat', () => {
    once();
    const odd: Step['fail'][] = [
      ...['ThrottlingError', 'ProvisionedThroughputExceeded', 'ItemCollectionSizeLimitExceeded', 'ValidationError', 'AccessDeniedException', 'SomethingNew'].map((code) => ({ op: 'TransactWriteItems', reasons: ['None', code] })),
      { op: 'TransactWriteItems', reasons: [] }, ...['ThrottlingException', 'TransactionInProgressException', 'ValidationException', 'RequestLimitExceeded', 'TransactionCanceledException'].map((name) => ({ op: 'TransactWriteItems', name })),
    ];
    const steps = odd.flatMap((fail) => [create(article()), put('i-1', 1, article()), publish('i-1', 1), unpublish('i-1', 1)].map((s) => ({ ...s, fail })));
    const r = play(steps, desk);
    r.forEach((x, i) => { expect(x.threw ? 'threw' : statusOf(x), `${JSON.stringify(odd[Math.floor(i / 4)])}, call ${i % 4}`).toBe('threw'); expect(x.lines).toHaveLength(1); });
  });
  test('the read after a lost race fails: a fault too', () => {
    once();
    const mk = (fail?: Step['fail']) => [
      { ...create(article({ request_id: 'req-ac13-race' }), WHO.hr, { cross: create(article({ request_id: 'req-ac13-race' })) }), ...(fail ? { fail } : {}) }, { ...put('i-1', 1, article(), WHO.hr, { cross: put('i-1', 1, article({ title: 'Theirs' }), WHO.hr2) }), ...(fail ? { fail } : {}) },
    ];
    mk().forEach((s, i) => {
      const fine = play([s], desk)[0]!;
      const cut = fine.calls.findIndex((c) => c.write);
      const before = fine.calls.slice(0, cut).filter((c) => c.op === 'GetItem').length;
      const x = play([mk({ op: 'GetItem', skip: before })[i]!], desk)[0]!;
      expect(statusOf(fine)).toBe(i ? 409 : 200);
      expect(x.threw ? 'threw' : statusOf(x)).toBe('threw');
    });
  });
});

test.describe('NH-461 the written description of the seven calls', () => {
  test('api/openapi.yaml: these seven no longer say "not ready"; 201 for a new item, 400 and 409 where the server gives them', () => {
    once();
    const paths = (readYaml(readFileSync(join(REPO, 'api', 'openapi.yaml'), 'utf8')) as { paths: Record<string, Record<string, { responses?: Record<string, unknown> }>> }).paths;
    for (const c of SEVEN) {
      const codes = Object.keys(paths[c.path]?.[c.method.toLowerCase()]?.responses ?? {});
      const what = `${c.method} ${c.path}: ${codes.join(', ')}`;
      expect.soft(codes, what).not.toContain('501');
      expect.soft(codes, what).toEqual(expect.arrayContaining(c === CREATE ? ['200', '201', '400', '409'] : [PUT, PUBLISH, UNPUBLISH].includes(c) ? ['200', '400', '409'] : ['200']));
    }
  });
});

test.describe('NH-461 on the test system', () => {
  test('AC-18 @pepla-dev Marula Foods: HR makes, changes, publishes and takes off one item; the Packing employee opens it only while it is published for them; the shop\'s HR never does', async ({ page, signIn }, testInfo) => {
    test.skip(!ON_DEV, 'Runs on the test system only.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once: two widths would change one item at the same time.');
    test.setTimeout(6 * 60_000);
    const api = devEmployeesApi();
    /** Signs in through the app and gives the calls of that person; the person is signed out again in the browser. */
    const signInAs = async (prefix: string) => {
      const login = { email: process.env[`${prefix}_EMAIL`] ?? '', password: process.env[`${prefix}_PASSWORD`] ?? '' };
      expect(!!login.email && !!login.password, `the ${prefix} sign-in is loaded (load-e2e-logins.py)`).toBe(true);
      const token = watchIdToken(page);
      await signIn.open();
      await signIn.signInAs(login);
      await expect.poll(token, { message: `${prefix}: the sign-in hands over an ID token`, timeout: 60_000 }).not.toBe('');
      const headers = { Authorization: `Bearer ${token()}`, 'content-type': 'application/json' };
      await signOutInApp(page); // the token in hand still works for its hour
      await page.context().clearCookies();
      return async (method: string, path: string, data?: unknown): Promise<{ status: number; body: any }> => {
        const r = await page.request.fetch(`${api}/v1/help-desk${path}`, { method, headers, ...(data === undefined ? {} : { data }) });
        return { status: r.status(), body: await r.json().catch(() => null) };
      };
    };
    const hr = await signInAs('E2E_HR_FACTORY');
    const packer = await signInAs('E2E_EMP_FACTORY');
    const shop = await signInAs('E2E_HR_SHOP');

    const reviewOn = new Date(Date.now() + 90 * DAY).toISOString().slice(0, 10);
    const content = { kind: 'article', title: 'NH-461 check on the test system', words: 'Made by the NH-461 check. It is taken off again at the end.', topic_id: 'other', review_on: reviewOn };
    const first = await hr('POST', '/hr/items', { request_id: 'nh-461-ac-18-fixed', ...content, audience: { kind: 'all' } });
    const say = (r: { status: number; body: any }) => `${r.status} ${JSON.stringify(r.body)}`;
    expect([200, 201], `made, or there from an earlier run: ${say(first)}`).toContain(first.status);
    const id = String(first.body?.id);
    expect(id, 'the server made the id').toMatch(/^itm_[A-Za-z0-9]{26}$/);
    let version = Number(first.body?.version);

    /** One change by HR from the version last seen. On a 409 it reads again and tries once more. */
    const change = async (what: string, method: string, tail: string, body: Record<string, unknown> = {}): Promise<any> => {
      let r = await hr(method, `/hr/items/${id}${tail}`, { ...body, version });
      if (r.status === 409) {
        const now = await hr('GET', `/hr/items/${id}`);
        testInfo.annotations.push({ type: 'retry', description: `${what}: 409 at version ${version}, now ${now.body?.version}` });
        version = Number(now.body?.version);
        r = await hr(method, `/hr/items/${id}${tail}`, { ...body, version });
      }
      expect(r.status, `${what}: ${say(r)}`).toBe(200);
      version = Number(r.body?.version);
      return r.body;
    };
    /** "Allowed" is not 401, 403 or 404, and not a fault: 501 is the answer of a call that is not built yet. */
    const opens = async (who: typeof packer): Promise<string> => {
      const s = (await who('GET', `/items/${id}`)).status;
      return s === 404 ? '404' : [401, 403].includes(s) || (s >= 500 && s !== 501) ? `unexpected ${s}` : 'allowed';
    };

    let broke: unknown;
    try {
      if (first.body?.state === 'PUBLISHED') await change('taken off after a broken-off run', 'POST', '/unpublish');
      expect(await opens(packer), 'before it is published').toBe('404');

      await change('for everyone', 'PUT', '', { ...content, audience: { kind: 'all' } });
      const live = await change('published for everyone', 'POST', '/publish');
      expect([live.state, live.published_version, live.audience]).toEqual(['PUBLISHED', version, { kind: 'all' }]);
      expect(await opens(packer), 'published for everyone').toBe('allowed');
      expect((await shop('GET', `/hr/items/${id}`)).status, 'the shop\'s HR').toBe(404);

      await change('for Dispatch', 'PUT', '', { ...content, audience: { kind: 'department', department: 'Dispatch' } });
      await change('published for Dispatch', 'POST', '/publish');
      expect(await opens(packer), 'published for Dispatch, the employee is in Packing').toBe('404');

      await change('for everyone again', 'PUT', '', { ...content, audience: { kind: 'all' } });
      await change('published for everyone again', 'POST', '/publish');
      expect(await opens(packer), 'published for everyone again').toBe('allowed');
    } catch (e) { broke = e; }
    // Taken off whatever happened above; the first thing that went wrong is the one reported.
    const now = await hr('GET', `/hr/items/${id}`);
    version = Number(now.body?.version);
    const off = await hr('POST', `/hr/items/${id}/unpublish`, { version });
    if (broke) throw broke;
    expect([off.status, off.body?.state], `taken off at the end: ${say(off)}`).toEqual([200, 'OFF']);
    expect(await opens(packer), 'taken off').toBe('404');
  });
});
