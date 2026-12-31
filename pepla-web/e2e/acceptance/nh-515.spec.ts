import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO } from './support/infra-harness';
import type { Row } from './support/nh-458/world';
import * as mine from './support/nh-465/world';
import { LETTERS, WHO, askBack, bodyOf, changes, close, hrSaid, note, notes, play, q, reply, saved, say, statusOf, under, type Played, type Step } from './support/nh-466/world';
import { ARABIC, FAMILY, HALVES, HEBREW, NEIGHBOURS, NEW_REFUSED, OLD_REFUSED, SMILE, at, named } from './support/nh-515/signs';

/**
 * NH-515 (HD-08 follow-up, red): what the server refuses when somebody types a question for HR. Spec onboarding-cards/specs/NH-515.md, sections 3 and 7. This file: AC-1 to AC-5,
 * run once, at 1280, before merge, with no browser: the real helpDeskMe and helpDeskHr on the stand-in AWS (support/nh-466/play.mjs). What the tests settle where the spec is
 * silent is in cards/nh-515.md (T-515.n). The pages (AC-6 to AC-10) are in nh-515-page.spec.ts. Nothing here calls AWS or any AI; every person and word is invented.
 *
 * The stand-in's own `marshall` takes any number, so a number that is too long is judged by the refusal, never by a crash.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the functions.');

let n = 0;
const request = (): string => `request-515-${String((n += 1)).padStart(4, '0')}`;
/** A question of Sipho's that HR has answered: he may write back or say whether it is sorted, and HR may write again. */
const hisTurn = (id: string): Row[] => q(id, { state: 'EMPLOYEE', topic: LETTERS });
const GOOD = { who: 'My bank', when: '2027-01-15' };
type Place = { name: string; field: 'words' | 'extra'; send: (words: string, id?: string, as?: string) => Step; kept: (r: Played, id: string) => unknown };
const lastWords = (r: Played, id: string) => under(r, 'MSG#', id).at(-1)?.words;
const extraOf = (r: Played, field: string) => under(r, 'MSG#', bodyOf(r)?.id).at(-1)?.extra?.find((e: any) => e.id === field)?.value;
const asking = (extra: Record<string, unknown>, words = 'A letter, please.'): Step => mine.send(WHO.sipho, { request_id: request(), topic_id: 'letters', words, extra: { ...GOOD, ...extra } });
/** Everywhere a person types words for HR, or HR for a person. */
const PLACES: Place[] = [
  { name: 'a new question', field: 'words', send: (w) => mine.send(WHO.sipho, { request_id: request(), words: w }), kept: (r) => lastWords(r, bodyOf(r)?.id) },
  { name: 'a one-line answer', field: 'extra', send: (w) => asking({ who: w }), kept: (r) => extraOf(r, 'who') },
  { name: 'a long answer', field: 'extra', send: (w) => asking({ more: w }), kept: (r) => extraOf(r, 'more') },
  { name: "the employee's reply", field: 'words', send: (w, id = 'q1', as = 'q') => mine.reply(WHO.sipho, { request_id: request(), words: w, seen: `{{${as}:seen}}` }, {}, id), kept: lastWords },
  ...(['sorted', 'not_sorted'] as const).map((outcome): Place => ({ name: `"${outcome}" with words`, field: 'words', send: (w, id = 'q1', as = 'q') => mine.outcome(WHO.sipho, { request_id: request(), outcome, words: w, seen: `{{${as}:seen}}`, version: 1 }, {}, id), kept: lastWords })),
  { name: "HR's reply", field: 'words', send: (w, id = 'q1') => reply(WHO.hr, { request_id: request(), words: w }, {}, id), kept: lastWords },
  { name: "HR's question back", field: 'words', send: (w, id = 'q1') => askBack(WHO.hr, { request_id: request(), words: w }, {}, id), kept: lastWords },
  { name: "HR's note", field: 'words', send: (w, id = 'q1') => note(WHO.hr, { request_id: request(), words: w }, {}, id), kept: (r, id) => notes(r, id).at(-1)?.words },
];
const ready = (): Step[] => [mine.form(WHO.sipho), mine.one(WHO.sipho, 'q1', { as: 'q' })];
/** Each step must be refused with this field, and write nothing. Said for all that go wrong at once. */
function refused(results: Played[], what: string[], field: string): void {
  const bad = results.map((r, i) => (statusOf(r) === 400 && JSON.stringify(bodyOf(r)) === JSON.stringify({ error: 'INVALID_FIELD', field }) && !changes(r).length ? null : `${what[i]}: ${say(r).slice(0, 120)}${changes(r).length ? ', and it wrote' : ''}`)).filter(Boolean);
  expect.soft(bad, `refused with "${field}", nothing written`).toEqual([]);
}
const fine = (r: Played, what: string): void => expect([200, 201], `${what}: ${say(r)}`).toContain(statusOf(r));

test.describe('NH-515 What the server takes (once, at 1280)', () => {
  test.describe.configure({ timeout: 180_000 });

  // ================================================================================================ AC-1
  for (const place of PLACES) {
    test(`AC-1 Hidden signs are refused in ${place.name}, wherever they stand, and nothing is written`, async () => {
      once();
      const cases = [...[...NEW_REFUSED, ...HALVES, ...OLD_REFUSED].map((c): [string, string] => [`${named(c)} in the middle`, `My number${at(c)} is here`]),
        ...[0x9f, 0x202a, 0x202e, 0x2066, 0x2069, 0xd83d, 0xde00].flatMap((c): [string, string][] => [[`${named(c)} first`, `${at(c)}My number`], [`${named(c)} last`, `My number${at(c)}`]]),
        ['two halves the wrong way round', `My ${at(0xde00)}${at(0xd83d)} number`], ['a half behind a whole picture sign', `My ${SMILE}${at(0xde00)} number`]];
      const r = play([...ready(), ...cases.map(([, w]) => ({ ...place.send(w), quiet: true })), place.send('My number is here')], hisTurn('q1'));
      refused(r.slice(2, -1), cases.map(([what]) => what), place.field);
      fine(r.at(-1)!, 'the same words without a sign');
      expect(place.kept(r.at(-1)!, 'q1')).toBe('My number is here');
    });
  }

  test('AC-1 What is just outside, whole picture signs, joined ones, Arabic and Hebrew with their marks, tabs and line breaks are stored as they were sent', async () => {
    once();
    const words = [...NEIGHBOURS.map((c): [string, string] => [named(c), `Before${at(c)}after`]), ['picture signs', `Thanks ${SMILE} ${FAMILY} bye`], ['Arabic and Hebrew', `${ARABIC} and ${HEBREW} here`], ['a tab', 'One\ttwo']] as [string, string][];
    const breaks: [string, string][] = [['line breaks', 'One\ntwo\r\nthree'], ['U+2028 and U+2029', `One${at(0x2028)}two${at(0x2029)}three`]];
    for (const place of PLACES) {
      const all = place.name === 'a one-line answer' ? words : [...words, ...breaks];
      const r = play([mine.form(WHO.sipho), ...all.flatMap(([, w], i) => [mine.one(WHO.sipho, `w${i}`, { as: `q${i}` }), place.send(w, `w${i}`, `q${i}`)])], all.flatMap((_x, i) => hisTurn(`w${i}`)));
      const bad = all.map(([what, w], i) => { const x = r[2 + 2 * i]!; return [200, 201].includes(statusOf(x) as number) && place.kept(x, `w${i}`) === w ? null : `${what}: ${say(x).slice(0, 160)}, kept ${JSON.stringify(place.kept(x, `w${i}`))}`; }).filter(Boolean);
      expect.soft(bad, place.name).toEqual([]);
    }
  });

  // ================================================================================================ AC-2
  test('AC-2 A one-line answer with a break inside is refused, for all four breaks; at its ends the break is trimmed off; a long answer and the question keep theirs', async () => {
    once();
    const four = [0x0a, 0x0d, 0x2028, 0x2029];
    const r = play([...ready(), ...four.map((c) => asking({ who: `My bank${at(c)}and me` })), asking({ who: 'My bank\r\nand me' }), ...four.map((c) => asking({ who: `${at(c)}My bank${at(c)}` })), ...four.map((c) => asking({ more: `One${at(c)}two` }, `Three${at(c)}four`))], hisTurn('q1'));
    refused(r.slice(2, 7), [...four.map(named), 'both together'], 'extra');
    four.forEach((c, i) => {
      fine(r[7 + i]!, `${named(c)} at the ends`);
      expect.soft(extraOf(r[7 + i]!, 'who'), `${named(c)} at the ends`).toBe('My bank');
      fine(r[11 + i]!, `${named(c)} where it may stand`);
      expect.soft([extraOf(r[11 + i]!, 'more'), lastWords(r[11 + i]!, bodyOf(r[11 + i]!).id)], `${named(c)} where it may stand`).toEqual([`One${at(c)}two`, `Three${at(c)}four`]);
    });
  });

  // ================================================================================================ AC-3
  test('AC-3 A question that was stored with such signs before this rule: the same request again gets that question, and nothing is written', async () => {
    once();
    const [words, bank, more] = [`Call ${at(0x202a)}082 555 0142${at(0x202c)} please`, `My${at(0x202e)} bank`, `Two${at(0x2067)} lines`];
    const body = { request_id: 'request-old-1', topic_id: 'letters', words: 'x', extra: { ...GOOD, more: 'x', copies: 2 } };
    const [, first] = play([mine.form(WHO.sipho), mine.send(WHO.sipho, body)]) as [Played, Played];
    fine(first, 'the question to plant the signs in');
    const { id } = bodyOf(first);
    const rows = first.rows!.filter((x) => x.pk === saved(first, id).pk).map((x) => (x.sk.startsWith('MSG#') ? { ...x, words, extra: (x['extra'] as any[]).map((e) => ({ ...e, value: { who: bank, more }[e.id as string] ?? e.value })) } : x));
    const old = { ...body, words, extra: { ...body.extra, who: bank, more } };
    const [, again, , fresh] = play([mine.form(WHO.sipho), mine.send(WHO.sipho, old), mine.form(WHO.sipho), mine.send(WHO.sipho, { ...old, request_id: 'request-new-1' })], rows) as [Played, Played, Played, Played];
    expect([statusOf(again), bodyOf(again)?.id], say(again)).toEqual([200, id]);
    expect(bodyOf(again).messages.map((m: any) => m.words), 'as it was stored').toEqual([words]);
    expect(changes(again), 'nothing is written').toEqual([]);
    refused([fresh], ['the same words as a new request'], 'words');
  });

  // ================================================================================================ AC-4
  test('AC-4 Numbers: 0 and both ends are taken, plus and minus; just outside is refused and nothing is written', async () => {
    once();
    const most = 999_999_999_999_999;
    const good = [0, 0.000001, 0.0000011, 1, 1000.5, most - 1, most].flatMap((v) => (v ? [v, -v] : [v]));
    const bad = [most + 0.125, most + 1, 9_007_199_254_740_992, 1e21, Number.MAX_VALUE, 0.0000009, 0.0000001, Number.MIN_VALUE].flatMap((v) => [v, -v]);
    const r = play([mine.form(WHO.sipho), ...good.map((v) => asking({ copies: v })), ...bad.map((v) => ({ ...asking({ copies: v }), quiet: true }))]);
    good.forEach((v, i) => { fine(r[1 + i]!, String(v)); expect.soft(extraOf(r[1 + i]!, 'copies'), 'stored as it was sent').toBe(v); });
    refused(r.slice(1 + good.length), bad.map(String), 'extra');
  });

  // ================================================================================================ AC-5
  test("AC-5 Only keys.mjs names the two fields of the day list; closing by either side and HR's reply still take a question off that list", async () => {
    once();
    const inside = (dir: string): string[] => readdirSync(join(REPO, dir), { withFileTypes: true }).flatMap((e) => (e.name === 'node_modules' ? [] : e.isDirectory() ? inside(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
    const files = ['lambda/shared/help-desk', ...readdirSync(join(REPO, 'lambda')).filter((d) => d.startsWith('helpDesk')).map((d) => `lambda/${d}`)].flatMap(inside).filter((f) => /\.m?js$/.test(f) && !/\.test\.m?js$/.test(f));
    expect(files, 'the files are found').toEqual(expect.arrayContaining(['lambda/shared/help-desk/keys.mjs', 'lambda/shared/help-desk/questions.mjs', 'lambda/helpDeskMe/index.mjs']));
    /** The code without its comments; a name put together from two pieces counts too. */
    const code = (f: string): string => ts.transpileModule(readFileSync(join(REPO, f), 'utf8'), { fileName: 'a.mjs', compilerOptions: { removeComments: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, allowJs: true } }).outputText;
    const names = /\bday_(pk|sk)\b|\bday_(?=['"`$])/;
    expect(code('lambda/shared/help-desk/keys.mjs')).toMatch(names);
    expect(files.filter((f) => f !== 'lambda/shared/help-desk/keys.mjs' && names.test(code(f))), 'these write the names by hand').toEqual([]);

    const onTheList = (id: string): Row[] => [...q(id), hrSaid(id, '2027-01-08T09:00:00.000Z', 'Here it is.')].map((x) => (x.sk === 'HEAD' ? { ...x, hr_last: 'reply' } : x));
    const day = (r: Played, id: string) => { const h = saved(r, id); return ['day_pk', 'day_sk'].filter((k) => k in h); };
    const ids = ['e1', 'h1', 'h2', 'h3'];
    const [start, byHim, byHr, replied, asked] = play([{ quiet: false } as Step, mine.outcome(WHO.sipho, { version: 1 }, {}, 'e1'), close(WHO.hr, {}, {}, 'h1'), reply(WHO.hr, {}, {}, 'h2'), askBack(WHO.hr, {}, {}, 'h3')], ids.flatMap(onTheList)) as [Played, Played, Played, Played, Played];
    for (const id of ids) expect(day(start, id), 'on the list first').toEqual(['day_pk', 'day_sk']);
    for (const [what, r, id, state] of [['sorted', byHim, 'e1', 'CLOSED'], ['closed by HR', byHr, 'h1', 'CLOSED'], ["HR's reply", replied, 'h2', 'EMPLOYEE'], ["HR's question back", asked, 'h3', 'EMPLOYEE']] as const) {
      fine(r, what);
      expect([saved(r, id).state, day(r, id)], `${what}: off the list`).toEqual([state, []]);
    }
  });
});
