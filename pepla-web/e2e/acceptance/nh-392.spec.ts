import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Locator, Page } from '@playwright/test';
import * as app from '../../src/app/ds/records/colour';
import type { CognitoFake, FakeAccount } from './support/cognito-fake';
import { DocumentsFake } from './support/documents-fake';
import { EmployeesFake } from './support/employees-fake';
import { FAKE, ON_DEV, avatarButton, expect, test as base, type SignInPage } from './support/fixtures';
import { REPO } from './support/infra-harness';
import { navItems, openNav } from './support/mod-02/shell-snapshot';
import { ModulesFake } from './support/mod-02/modules-fake';
import { NAMES } from './support/nh-388/company-fake';
import { call as companyCall, card as card388, cards as cards388, A as A388, B as B388 } from './support/nh-388/world';
import { A, B, NAME, after, awsCalls, card as cardOfAs, cardOf, cardRow, changesOf, claims, historyOf, read, save, same, world, writes, type Row, type Run } from './support/nh-391/world';
import { AMBER, SHADES, TEAL, YELLOW, VIOLET, rgb } from './support/nh-392/shades';
import { ColourFake, DETAILS, type Card, type Company } from './support/nh-392/colour-fake';
import { forgetSignIn } from './support/sign-in-again';

/**
 * NH-392 (MT-06), lock nh-392: the company colour. An Administrator picks it on Logo and colour, the server checks it and decides
 * (everywhere or header only), and the header, buttons and links of that company's signed-in frames change. Spec:
 * onboarding-cards/specs/NH-392.md (spec check round 3), AC-1 to AC-15, decisions D-392.1 to .15; words W-392.1 to .6. Card notes for
 * these tests: cards/nh-392.md. It stands on NH-391's locks (nh-391 step A server, nh-391-page the Company page).
 *
 * AC-1 to AC-8 run the real handlers (manageCompany, getCompanyModules) once each in a fresh Node process against a fake AWS
 * (support/nh-391/world.ts, support/nh-388/world.ts) and, for AC-3, import the server's lambda/shared/brand-colour.mjs next to the
 * app's ds/records/colour.ts. They run once, at 1280. AC-9 to AC-15 open the app at 1280 and 390 against one stand-in for the three
 * routes (support/nh-392/colour-fake.ts), whose shades come from support/nh-392/shades.ts (AC-1 and AC-3 pin that table to the real
 * server file). No dev test (D-392.12). Words marked "to confirm" are tested as written. Nothing here calls AWS, Bedrock or any AI.
 */
const once = (): void => base.skip(base.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280: it runs handlers or reads files.');
const T = (n = 3) => base.setTimeout(n * 60_000);
const say = (r: Run): string => `${r.status} ${r.raw.slice(0, 400)}${r.error ? ` threw ${r.error.name}: ${r.error.message.slice(0, 600)}` : ''}`;
const s = (v: string) => ({ S: v });
const WORDS_HEX = 'Enter 6 characters, like 00668D';
const MINT_LIKE = '0E7C70'; // 5.1 to 1 on white, but looks like Batsi's mint
const RED_LIKE = 'B0123F'; // 7.0 to 1 on white, but looks like the error red
const HEX6 = /^[0-9A-F]{6}$/;
const sideAV = (o: Record<string, string>) => ({ M: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, s(v)])) });
/** The stored shades attribute for a table entry. */
const shadesAV = (hex: string) => ({ M: { light: sideAV(SHADES[hex]!.light), dark: sideAV(SHADES[hex]!.dark) } });
/** A card attribute set that holds a colour as the server stores it. */
const colourAttrs = (hex: string): Row => ({ colour: s(hex), colour_use: s(SHADES[hex]!.use), colour_shades: shadesAV(hex) });
const fullA = (over: Row = {}): Row => cardOfAs(A, NAME.A, { founding: { BOOL: true }, modules: { SS: ['onboarding', 'recruitment'] }, how: s('naleko-script'), details_version: { N: '2' }, ...over });
const cardWithout = (c: Record<string, any> | undefined, ...keys: string[]) => Object.fromEntries(Object.entries(c ?? {}).filter(([k]) => !keys.includes(k)));
/** A stored map as plain values (colour_shades). */
const unm = (v: any): any => (v && typeof v === 'object' && 'M' in v ? Object.fromEntries(Object.entries(v.M).map(([k, x]) => [k, unm(x)])) : v && typeof v === 'object' && 'S' in v ? v.S : v);
const COLOUR_KEYS = ['colour', 'colour_use', 'colour_shades'];
const LINE_KINDS = (w: { tables: any }, id: string) => historyOf(w, id).filter((r) => r['kind'] === 'DETAILS');
/** The attribute names the card Update of a run's transaction sets or removes. */
function updatePaths(r: Run): string[] {
  const upd = writes(r).flatMap((c) => (c.input?.TransactItems ?? []) as any[]).map((i) => i.Update).find(Boolean) ?? writes(r).find((c) => c.op === 'UpdateItem')?.input;
  if (!upd) return [];
  const names = (upd.ExpressionAttributeNames ?? {}) as Record<string, string>;
  const out = new Set<string>();
  for (const m of String(upd.UpdateExpression ?? '').matchAll(/#\w+/g)) if (names[m[0]]) out.add(names[m[0]]!);
  return [...out].sort();
}
const logsOf = (r: { logs: string[] }) => r.logs.join('\n');

base.describe('NH-392 the server and the shared rule (runs the handlers once, at 1280)', () => {
  base('AC-1 Save a colour that passes: 200; the card holds colour, colour_use and colour_shades (the values the rule gives); details_version + 1; one DETAILS line { colour, null to 00668D } in the same transaction; every other card attribute byte-equal', () => {
    once(); T(4);
    const planted = fullA({ logo_key: s('logos/a.png'), created_at: s('2026-10-01T08:00:00.000Z'), status: s('ACTIVE'), details_version: { N: '2' }, size: s('SMALL'), address: s('12 Harbour Road, Durban') });
    const start = world({ cardA: planted });
    const before = cardOf(start, A)!;
    const r = save({ version: 2, colour: TEAL }, {}, { world: start });
    expect(r.status, say(r)).toBe(200);
    expect(r.body?.colour, 'the answer carries the stored colour: the hex, the verdict and the shades').toEqual({ hex: TEAL, ...SHADES[TEAL] });
    expect(Object.keys(r.body ?? {}).sort(), 'the answer: colour joins details, version and history').toEqual(['colour', 'details', 'history', 'version']);
    expect(Object.keys(r.body.details).sort(), 'details keeps exactly its five keys').toEqual(['address', 'country', 'name', 'registration_number', 'size']);
    expect(r.body.version).toBe(3);
    const c = cardOf(after(r), A)!;
    expect.soft(c['colour'], 'the card holds the hex').toBe(TEAL);
    expect.soft(c['colour_use'], 'the server made the verdict').toBe('everywhere');
    expect.soft(unm(cardRow(after(r), A)!['colour_shades']), 'the card holds the shades (light bold 00668D, dark bold 3B8DB6)').toEqual({ light: SHADES[TEAL]!.light, dark: SHADES[TEAL]!.dark });
    expect.soft(c['details_version'], 'version + 1').toBe('3');
    expect.soft(cardWithout(c, ...COLOUR_KEYS, 'details_version'), 'every other attribute is byte-equal').toEqual(cardWithout(before, ...COLOUR_KEYS, 'details_version'));
    expect.soft(updatePaths(r), 'the card update names colour, its verdict, its shades and the version, nothing else').toEqual([...COLOUR_KEYS, 'details_version'].sort());
    expect.soft(same(cardRow(after(r), B), cardRow(start, B)), 'B\'s card is untouched').toBe(true);
    expect.soft(writes(r).map((w) => w.op), 'one write call, a transaction').toEqual(['TransactWriteItems']);
    const items: any[] = writes(r)[0]!.input.TransactItems;
    expect.soft(items.map((i) => Object.keys(i)[0]).sort(), 'an Update and a Put').toEqual(['Put', 'Update']);
    const lines = LINE_KINDS(after(r), A);
    expect(lines.length, 'one new DETAILS line').toBe(1);
    expect.soft(changesOf(lines[0]!), 'the line says what changed').toEqual([{ field: 'colour', from: null, to: TEAL }]);
    expect.soft(JSON.stringify(lines[0]), 'no verdict or shades on the line').not.toMatch(/everywhere|3B8DB6|colour_shades|colour_use/);
    expect.soft(r.body.history[0], 'the answer lists it first').toMatchObject({ kind: 'DETAILS', changes: [{ field: 'colour', from: null, to: TEAL }] });
    // The stand-in's table is the server's (so the page tests cannot drift): the second table entry too.
    const y = save({ version: 2, colour: YELLOW }, {}, { world: start });
    expect.soft(y.body?.colour, 'the yellow\'s answer is the table\'s').toEqual({ hex: YELLOW, ...SHADES[YELLOW] });
    // A colour change and a name change in one save: one version step, one transaction, two history changes.
    const both = save({ version: 2, colour: TEAL, name: 'Kestrel Holdings' }, {}, { world: start });
    expect.soft(both.status, say(both)).toBe(200);
    expect.soft(both.body?.version, 'one version step').toBe(3);
    expect.soft(changesOf(LINE_KINDS(after(both), A)[0]!).map((x) => x.field).sort(), 'both fields on one line').toEqual(['colour', 'name']);
  });

  base('AC-2 Header only: a colour that fails contrast, one that passes but looks like the mint, one like the error red: each stored as header, no bold, hovered or pressed; "#00668d " is stored as 00668D', () => {
    once(); T(4);
    for (const hex of [YELLOW, MINT_LIKE, RED_LIKE]) {
      const r = save({ version: 0, colour: hex });
      expect(r.status, `${hex}: ${say(r)}`).toBe(200);
      const c = cardOf(after(r), A)!;
      expect.soft(c['colour'], `${hex}: stored`).toBe(hex);
      expect.soft(c['colour_use'], `${hex}: header only`).toBe('header');
      const shades = unm(cardRow(after(r), A)!['colour_shades']);
      expect.soft(shades.light.header, `${hex}: light header is the typed colour`).toBe(hex);
      for (const side of ['light', 'dark']) {
        expect.soft(Object.keys(shades[side]).sort(), `${hex}: ${side} has a header and its text only`).toEqual(['header', 'header_text']);
        expect.soft(shades[side].header_text, `${hex}: ${side} header text is white or ink`).toMatch(/^(FFFFFF|1B1640)$/);
      }
      expect.soft(shades.dark.header, `${hex}: the dark header stays the typed colour`).toBe(hex);
      expect.soft(r.body.colour, `${hex}: the answer`).toMatchObject({ hex, use: 'header' });
      expect.soft(r.body.colour.light.bold, `${hex}: no bold`).toBeUndefined();
    }
    const odd = save({ version: 0, colour: ' #00668d ' });
    expect(odd.status, say(odd)).toBe(200);
    expect.soft(cardOf(after(odd), A)!['colour'], 'trimmed, one # dropped, upper-cased').toBe(TEAL);
    expect.soft(cardOf(after(odd), A)!['colour_use']).toBe('everywhere');
    expect.soft(changesOf(LINE_KINDS(after(odd), A)[0]!), 'the line holds the cleaned hex').toEqual([{ field: 'colour', from: null, to: TEAL }]);
  });

  base('AC-3 One rule in two places: the server file and the app part give the same contrast, suggestion and verdict for 9 fixed and 200 seeded colours; the violet gives the standard light steps; the dark partner is the part\'s', async () => {
    once(); T(4);
    const server = (await import(pathToFileURL(join(REPO, 'lambda', 'shared', 'brand-colour.mjs')).href)) as Record<string, any>;
    for (const name of ['contrast', 'nearestPassing', 'looksLike', 'checkColour']) expect(typeof server[name], `brand-colour.mjs exports ${name}`).toBe('function');
    const fixed = ['00668D', 'F2B705', '5B4BD6', '2BB3A3', 'AD093E', '000000', 'FFFFFF', '1B1640', 'A16900'];
    let seed = 20261215;
    const next = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed; };
    const random = Array.from({ length: 200 }, () => (next() % 0x1000000).toString(16).padStart(6, '0').toUpperCase());
    const bad: string[] = [];
    for (const hex of [...fixed, ...random]) {
      const c = server['checkColour'](hex);
      const part = app.contrast(hex, 'FFFFFF') >= 4.5 && !app.looksLike(hex, '2BB3A3') && !app.looksLike(hex, 'AD093E');
      if (Math.abs(server['contrast'](hex, 'FFFFFF') - app.contrast(hex, 'FFFFFF')) > 1e-9) bad.push(`${hex}: contrast on white`);
      if (Math.abs(server['contrast'](hex, '1B1640') - app.contrast(hex, '1B1640')) > 1e-9) bad.push(`${hex}: contrast on the dark surface`);
      if (server['nearestPassing'](hex, 'FFFFFF') !== app.nearestPassing(hex, 'FFFFFF')) bad.push(`${hex}: suggestion on white`);
      if (server['nearestPassing'](hex, '1B1640') !== app.nearestPassing(hex, '1B1640')) bad.push(`${hex}: partner on the dark surface`);
      for (const other of ['2BB3A3', 'AD093E']) if (server['looksLike'](hex, other) !== app.looksLike(hex, other)) bad.push(`${hex}: looks like ${other}`);
      if ((c.use === 'everywhere') !== part) bad.push(`${hex}: the verdict (server ${c.use}, part ${part ? 'everywhere' : 'header'})`);
      if (c.hex !== hex || c.light.header !== hex) bad.push(`${hex}: hex and light header`);
      const expectText = (h: string) => (app.contrast(h, 'FFFFFF') >= app.contrast(h, '1B1640') ? 'FFFFFF' : '1B1640');
      if (c.light.header_text !== expectText(c.light.header) || c.dark.header_text !== expectText(c.dark.header)) bad.push(`${hex}: header text`);
      for (const side of [c.light, c.dark]) for (const v of Object.values(side)) if (!HEX6.test(String(v))) bad.push(`${hex}: ${v} is not six upper-case hex characters`);
      if (c.use === 'everywhere') {
        if (c.dark.bold !== app.nearestPassing(hex, '1B1640')) bad.push(`${hex}: dark bold`);
        if (c.dark.header !== c.dark.bold) bad.push(`${hex}: dark header is the dark bold when everywhere`);
        const dl = (h: string) => app.toOklch(h).l;
        if (Math.abs(dl(c.dark.hovered) - dl(c.dark.bold) - 0.08) > 0.02 && dl(c.dark.bold) < 0.9) bad.push(`${hex}: dark hovered is not +0.08`);
        if (Math.abs(dl(c.dark.pressed) - dl(c.dark.bold) - 0.15) > 0.02 && dl(c.dark.bold) < 0.84) bad.push(`${hex}: dark pressed is not +0.15`);
        if (c.light.bold !== hex) bad.push(`${hex}: light bold`);
        if (dl(hex) - 0.12 > 0.05 && Math.abs(dl(hex) - dl(c.light.hovered) - 0.12) > 0.02) bad.push(`${hex}: light hovered is not -0.12`);
        if (dl(hex) - 0.2 > 0.05 && Math.abs(dl(hex) - dl(c.light.pressed) - 0.2) > 0.02) bad.push(`${hex}: light pressed is not -0.20`);
      } else {
        for (const side of [c.light, c.dark]) if (Object.keys(side).length !== 2) bad.push(`${hex}: header-only keeps header and text only`);
      }
    }
    expect(bad, 'the server and the app part agree on every colour').toEqual([]);
    // The violet gives the standard light steps; dark is the part's (the tokens are not compared).
    const v = server['checkColour']('5B4BD6');
    expect(Math.abs(app.toOklch(v.light.hovered).l - app.toOklch('3E2F9B').l), 'light hovered is the token\'s step').toBeLessThanOrEqual(0.02);
    expect(Math.abs(app.toOklch(v.light.pressed).l - app.toOklch('2A1B74').l), 'light pressed is the token\'s step').toBeLessThanOrEqual(0.02);
    expect(v.dark.bold, 'the dark partner is what the part\'s dark preview shows').toBe(app.nearestPassing('5B4BD6', '1B1640'));
    // The table the page tests use is the server's own answer.
    for (const [hex, want] of Object.entries(SHADES)) expect.soft(server['checkColour'](hex), `the stand-in table for ${hex}`).toEqual({ hex, ...want });
    // The file stays dependency-free (a Lambda cannot import app code) and the word "modules" is not in it (mod-01 AC-7).
    const text = readFileSync(join(REPO, 'lambda', 'shared', 'brand-colour.mjs'), 'utf8');
    expect.soft([...text.matchAll(/^\s*import\b[^\n]*$/gm)].map((m) => m[0]).filter((l) => !/from\s+['"]node:/.test(l)), 'imports nothing but node: modules').toEqual([]);
    expect.soft(/\bmodules\b/i.test(text), 'the word "modules" is not in the file').toBe(false);
  });

  base('AC-4 The verdict is the server\'s: colour_use, colour_shades, verdict or use, alone or with colour, is refused 400 NOT_ALLOWED naming them; nothing read or written', () => {
    once(); T(3);
    const bodies: Array<[Record<string, unknown>, string[]]> = [
      [{ version: 0, colour: YELLOW, colour_use: 'everywhere' }, ['colour_use']],
      [{ version: 0, colour_use: 'everywhere' }, ['colour_use']],
      [{ version: 0, colour: YELLOW, colour_shades: SHADES[TEAL] }, ['colour_shades']],
      [{ version: 0, verdict: 'everywhere' }, ['verdict']],
      [{ version: 0, colour: YELLOW, use: 'everywhere', verdict: 'everywhere', colour_use: 'everywhere', colour_shades: {} }, ['colour_shades', 'colour_use', 'use', 'verdict'].sort()],
    ];
    for (const [body, fields] of bodies) {
      const r = save(body);
      expect(r.status, `${Object.keys(body).join('+')}: ${say(r)}`).toBe(400);
      expect.soft(r.body, 'NOT_ALLOWED naming them, in order').toEqual({ error: 'NOT_ALLOWED', fields });
      expect.soft(awsCalls(r).map((c) => `${c.service}:${c.op}`), 'nothing read or written').toEqual([]);
    }
    const ok = save({ version: 0, colour: YELLOW });
    expect(cardOf(after(ok), A)!['colour_use'], 'a failing colour is never stored as everywhere').toBe('header');
  });

  base('AC-5 Checks: 12345, 1234567, GGGGGG, #12345, "00 668D" each 400 problems.colour with the part\'s words and nothing written; with a bad name both problems at once; a number, boolean, object or array is BAD_VALUE colour with no AWS call; fixed order puts size first', () => {
    once(); T(4);
    for (const bad of ['12345', '1234567', 'GGGGGG', '#12345', '00 668D']) {
      const r = save({ version: 0, colour: bad });
      expect.soft(r.status, `${JSON.stringify(bad)}: ${say(r)}`).toBe(400);
      expect.soft(r.body, `${JSON.stringify(bad)}: the part's words under colour`).toEqual({ problems: { colour: WORDS_HEX } });
      expect.soft(writes(r).length, `${JSON.stringify(bad)}: nothing written`).toBe(0);
    }
    const both = save({ version: 0, colour: '12345', name: '' });
    expect.soft(both.status).toBe(400);
    expect.soft(both.body?.problems, 'both problems at once').toEqual({ name: 'Enter the company name.', colour: WORDS_HEX });
    for (const wrong of [5, true, { a: 1 }, ['00668D']]) {
      const r = save({ version: 0, colour: wrong });
      expect.soft(r.status, `${JSON.stringify(wrong)}: ${say(r)}`).toBe(400);
      expect.soft(r.body, `${JSON.stringify(wrong)}: BAD_VALUE colour`).toEqual({ error: 'BAD_VALUE', field: 'colour' });
      expect.soft(awsCalls(r).map((c) => `${c.service}:${c.op}`), `${JSON.stringify(wrong)}: no AWS call`).toEqual([]);
    }
    const order = save({ version: 0, colour: 5, size: 7 });
    expect.soft(order.body, 'a wrong-type size is named before a wrong-type colour (colour last)').toEqual({ error: 'BAD_VALUE', field: 'size' });
    const alone = save({ version: 0, colour: '00668D', size: 'LARGE' });
    expect.soft(alone.status, 'colour with a detail field is a valid save').toBe(200);
  });

  base('AC-6 Reset and repeats: null, "" and spaces each remove colour, colour_use and colour_shades and write one line to null; the same hex again (any case, # or spaces) and clearing when none is stored write nothing; a stale version is 409 with the latest', () => {
    once(); T(5);
    const start = world({ cardA: fullA(colourAttrs(TEAL)) });
    const before = cardOf(start, A)!;
    for (const clear of [null, '', '   ']) {
      const r = save({ version: 2, colour: clear }, {}, { world: start });
      expect(r.status, `${JSON.stringify(clear)}: ${say(r)}`).toBe(200);
      const c = cardOf(after(r), A)!;
      expect.soft(COLOUR_KEYS.filter((k) => k in c), `${JSON.stringify(clear)}: the three attributes are removed`).toEqual([]);
      expect.soft(c['details_version'], `${JSON.stringify(clear)}: version + 1`).toBe('3');
      expect.soft(cardWithout(c, 'details_version'), `${JSON.stringify(clear)}: everything else byte-equal`).toEqual(cardWithout(before, ...COLOUR_KEYS, 'details_version'));
      expect.soft(changesOf(LINE_KINDS(after(r), A)[0]!), `${JSON.stringify(clear)}: one line to null`).toEqual([{ field: 'colour', from: TEAL, to: null }]);
      expect.soft('colour' in r.body, `${JSON.stringify(clear)}: the answer has no colour key`).toBe(false);
      expect.soft(updatePaths(r), `${JSON.stringify(clear)}: the update names the three and the version`).toEqual([...COLOUR_KEYS, 'details_version'].sort());
    }
    for (const same_ of ['00668d', '#00668D', ' 00668D ', TEAL]) {
      const r = save({ version: 2, colour: same_ }, {}, { world: start });
      expect.soft(r.status, `${JSON.stringify(same_)}: ${say(r)}`).toBe(200);
      expect.soft(writes(r).length, `${JSON.stringify(same_)}: nothing written`).toBe(0);
      expect.soft(r.body?.colour, `${JSON.stringify(same_)}: the current answer`).toEqual({ hex: TEAL, ...SHADES[TEAL] });
      expect.soft(r.body?.version, `${JSON.stringify(same_)}: the same version`).toBe(2);
    }
    const none = save({ version: 0, colour: null });
    expect.soft(none.status, say(none)).toBe(200);
    expect.soft(writes(none).length, 'clearing when none is stored writes nothing').toBe(0);
    const stale = save({ version: 1, colour: YELLOW }, {}, { world: start });
    expect(stale.status, say(stale)).toBe(409);
    expect.soft(stale.body?.error).toBe('CHANGED');
    expect.soft(stale.body?.latest?.colour, 'the latest includes the colour').toEqual({ hex: TEAL, ...SHADES[TEAL] });
    expect.soft(stale.body?.latest?.version).toBe(2);
    expect.soft(writes(stale).length, 'nothing written on a stale save').toBe(0);
  });

  base('AC-7 Roles and company B: HR, manager, employee, guest, tick-only and an access token are refused 403 with no AWS call; a company B Administrator\'s save changes only B\'s card and history; A\'s colour is in no part of B\'s answers; a company id in the body is refused', () => {
    once(); T(5);
    const groups: Record<string, string> = { hr: '[hr_staff]', manager: '[manager]', employee: '[employee]', guest: '[guest]', tick: '[perm-it perm-recruitment]' };
    for (const [who, g] of Object.entries(groups)) {
      const r = save({ version: 0, colour: TEAL }, { claims: claims('adminA', { 'cognito:groups': g }) });
      expect.soft(r.status, `${who}: ${say(r)}`).toBe(403);
      expect.soft(awsCalls(r).map((c) => `${c.service}:${c.op}`), `${who}: no AWS call`).toEqual([]);
    }
    const token = save({ version: 0, colour: TEAL }, { claims: claims('adminA', { token_use: 'access' }) });
    expect.soft(token.status, `an access token: ${say(token)}`).toBe(403);
    expect.soft(awsCalls(token).map((c) => `${c.service}:${c.op}`), 'an access token: no AWS call').toEqual([]);
    // A has a colour; B saves its own.
    const start = world({ cardA: fullA(colourAttrs(YELLOW)) });
    const r = save({ version: 0, colour: TEAL }, { who: 'adminB' }, { world: start });
    expect(r.status, say(r)).toBe(200);
    expect.soft(cardOf(after(r), B)!['colour'], 'B\'s card holds the colour').toBe(TEAL);
    expect.soft(same(cardRow(after(r), A), cardRow(start, A)), 'A\'s card is byte-equal').toBe(true);
    expect.soft(historyOf(after(r), A).length, 'A\'s history gains nothing').toBe(historyOf(start, A).length);
    expect.soft(LINE_KINDS(after(r), B).length, 'B\'s history gains one line').toBe(1);
    expect.soft(r.raw + logsOf(r), 'A\'s colour and name are in no part of B\'s answer or logs').not.toMatch(new RegExp(`${YELLOW}|Kestrel`, 'i'));
    const bRead = read({ who: 'adminB' }, { world: after(r) });
    expect.soft(bRead.body?.colour?.hex, 'B reads B\'s colour').toBe(TEAL);
    expect.soft(bRead.raw, 'A\'s colour is not in B\'s read').not.toMatch(new RegExp(YELLOW, 'i'));
    for (const key of ['tenant_id', 'company_id', 'tenantId']) {
      const x = save({ version: 0, colour: TEAL, [key]: A }, { who: 'adminB' }, { world: start });
      expect.soft(x.status, `${key} in the body: ${say(x)}`).toBe(400);
      expect.soft(x.body, `${key} in the body is NOT_ALLOWED`).toEqual({ error: 'NOT_ALLOWED', fields: [key] });
      expect.soft(writes(x).length, `${key}: nothing written`).toBe(0);
    }
  });

  base('AC-8 The reads: the admin read and "my company" answer colour only when the card holds one (no hex on "my company"); a stored value that is not valid is left out with one log line and a 200', () => {
    once(); T(5);
    // The admin read.
    const plain = read();
    expect.soft(Object.keys(plain.body ?? {}).sort(), 'a card with no colour: the answer is unchanged').toEqual(['details', 'history', 'version']);
    const held = read({}, { world: world({ cardA: fullA(colourAttrs(TEAL)) }) });
    expect.soft(Object.keys(held.body ?? {}).sort(), 'a card with a colour adds one key').toEqual(['colour', 'details', 'history', 'version']);
    expect.soft(held.body?.colour, 'the stored values').toEqual({ hex: TEAL, ...SHADES[TEAL] });
    expect.soft(Object.keys(held.body.details).sort(), 'details keeps its five keys').toEqual(['address', 'country', 'name', 'registration_number', 'size']);
    // "My company" (GET /v1/company on getCompanyModules).
    const rows = (a: Row): Row[] => cards388().map((r) => (r['pk']?.S === `TENANT#${A388}` && r['sk']?.S === 'PROFILE' ? { ...r, ...a } : r));
    const none = companyCall({ who: 'hrA' }, { rows: cards388() });
    expect.soft(none.status, `no colour: ${none.raw}`).toBe(200);
    expect.soft(none.body, 'no colour: exactly { name, paused }').toEqual({ name: NAMES.A, paused: false });
    for (const who of ['hrA', 'empA', 'guestA', 'managerA', 'adminA'] as const) {
      const r = companyCall({ who }, { rows: rows(colourAttrs(TEAL)) });
      expect.soft(r.body, `${who}: everyone in the company gets it, with no hex`).toEqual({ name: NAMES.A, paused: false, colour: { use: 'everywhere', light: SHADES[TEAL]!.light, dark: SHADES[TEAL]!.dark } });
    }
    const y = companyCall({ who: 'hrA' }, { rows: rows(colourAttrs(YELLOW)) });
    expect.soft(y.body?.colour, 'header only: its two values per theme').toEqual({ use: 'header', light: SHADES[YELLOW]!.light, dark: SHADES[YELLOW]!.dark });
    const one = companyCall({ who: 'hrA' }, { rows: rows(colourAttrs(TEAL)) });
    expect.soft(one.dynamo.filter((c) => c.op === 'GetItem').length, 'one read of the card').toBe(1);
    expect.soft(one.dynamo.length, 'and nothing else').toBe(1);
    const bOnly = companyCall({ who: 'hrB' }, { rows: rows(colourAttrs(TEAL)) });
    expect.soft(bOnly.body, 'company B is not given A\'s colour').toEqual({ name: NAMES.B, paused: false });
    // Stored values that are not valid.
    const light = SHADES[TEAL]!.light; const dark = SHADES[TEAL]!.dark;
    const shades = (l: Record<string, string>, d: Record<string, string>) => ({ M: { light: sideAV(l), dark: sideAV(d) } });
    const badOnes: Array<[string, Row]> = [
      ['colour_use another word', { ...colourAttrs(TEAL), colour_use: s('BAR_AND_BUTTONS') }],
      ['a shade with markup', { ...colourAttrs(TEAL), colour_shades: shades(light, { ...dark, bold: '00668D;}body{x:y' }) }],
      ['a shade that is a word', { ...colourAttrs(TEAL), colour_shades: shades({ ...light, header: 'red' }, dark) }],
      ['a short shade', { ...colourAttrs(TEAL), colour_shades: shades({ ...light, hovered: '0066' }, dark) }],
      ['a lower-case shade', { ...colourAttrs(TEAL), colour_shades: shades(light, { ...dark, pressed: '6cbce7' }) }],
      ['everywhere with no bold', { ...colourAttrs(TEAL), colour_shades: shades({ header: light.header, header_text: light.header_text }, dark) }],
      ['no shades at all', { colour: s(TEAL), colour_use: s('everywhere') }],
    ];
    for (const [what, attrs] of badOnes) {
      const r = companyCall({ who: 'hrA' }, { rows: rows(attrs) });
      expect.soft(r.status, `${what}: ${r.raw}`).toBe(200);
      expect.soft(r.body, `${what}: no colour key, the name still answered`).toEqual({ name: NAMES.A, paused: false });
      const lines = r.logs.filter((l) => /Company colour unreadable/.test(l));
      expect.soft(lines.length, `${what}: one log line`).toBe(1);
      expect.soft(lines[0] ?? '', `${what}: the line names the company id`).toContain(A388);
      expect.soft(logsOf(r), `${what}: no stored value in the logs`).not.toMatch(/body\{x:y|0066|BAR_AND_BUTTONS/);
    }
    const clean = companyCall({ who: 'hrA' }, { rows: rows(colourAttrs(TEAL)) });
    expect.soft(clean.logs.filter((l) => /unreadable/i.test(l)), 'a valid colour logs nothing about it').toEqual([]);
    expect.soft(B388, 'B\'s id is not A\'s').not.toBe(A388);
  });
});

// ================================================================================================================================
// The pages (AC-9 to AC-15), at 1280 and 390, against the stand-in
// ================================================================================================================================
type Fixtures = { colours: ColourFake | null; modules: ModulesFake | null; list: EmployeesFake | null; docs: DocumentsFake | null };

const PRODUCT = 'Naleko People';
const SCREEN = '/admin/logo-and-colour';
const W = {
  page: 'Logo and colour', // W-392.1 (to confirm)
  card: 'Colour',
  saved: 'Accent colour saved', // W-392.2
  loadFail: 'Logo and colour could not be loaded.', // W-392.4 (to confirm)
  tryAgain: 'Try again',
  changed: 'Someone else changed this. Here is the latest.', // W-392.5
  failed: 'This could not be saved. Your changes are still here. Try again.',
  six: WORDS_HEX, // W-392.6, the part's own line
  save: 'Save accent colour',
  reset: 'Use the standard colour',
  standard: 'Standard colour',
};
const A_NAME = NAMES.A;
const CARDS: Record<Company, Card> = {
  A: {
    details: { name: A_NAME, country: 'ZA', registration_number: null, address: '12 Dock Road, Cape Town, 8001', size: 'SMALL' },
    version: 3,
    colour: TEAL,
    history: [
      { kind: 'DETAILS', at: '2026-12-12T07:00:00.000Z', who: 'Nomsa Dlamini', changes: [{ field: 'colour' as never, from: YELLOW, to: null }] },
      { kind: 'DETAILS', at: '2026-12-11T07:00:00.000Z', who: null, changes: [{ field: 'colour' as never, from: TEAL, to: YELLOW }] },
      { kind: 'DETAILS', at: '2026-12-10T07:00:00.000Z', who: 'Nomsa Dlamini', changes: [{ field: 'colour' as never, from: null, to: TEAL }] },
      { kind: 'CREATED', at: '2026-12-01T06:00:00.000Z', how: 'onboarding_call' },
    ],
  },
  B: { details: { name: NAMES.B, country: 'ZM', registration_number: '120034567', address: null, size: null }, version: 0, colour: null, history: [] },
};

const PASSWORD = 'winter-protea-2026';
type Who = FakeAccount & { company: Company };
const who = (p: Who): Who => p;
const KESTREL = 'kestrel-freight.co.za';
const P = {
  adminA: who({ email: `nomsa.dlamini@${KESTREL}`, givenName: 'Nomsa', familyName: 'Dlamini', groups: ['admin'], company: 'A' }),
  adminHrA: who({ email: `thandi.dube@${KESTREL}`, givenName: 'Thandi', familyName: 'Dube', groups: ['admin', 'hr_staff'], company: 'A' }),
  adminB: who({ email: 'lerato.molefe@umoya-water.co.za', givenName: 'Lerato', familyName: 'Molefe', groups: ['admin'], company: 'B' }),
  hrA: who({ ...FAKE.hr, company: 'A' }),
  hrB: who({ email: 'zodwa.mkhize@umoya-water.co.za', givenName: 'Zodwa', familyName: 'Mkhize', groups: ['hr_staff'], company: 'B' }),
  managerA: who({ email: `refilwe.sithole@${KESTREL}`, givenName: 'Refilwe', familyName: 'Sithole', groups: ['manager'], company: 'A' }),
  empA: who({ ...FAKE.employee, company: 'A' }),
  guestHrA: who({ email: `bongani.cele@${KESTREL}`, givenName: 'Bongani', familyName: 'Cele', groups: ['guest', 'hr_staff'], company: 'A' }),
};
const fullName = (w: Who) => `${w.givenName} ${w.familyName}`;

const test = base.extend<Fixtures>({
  list: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new EmployeesFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  docs: [async ({ context, baseURL }, use) => { if (ON_DEV) return use(null); const f = new DocumentsFake(new URL(baseURL!).origin); await f.install(context); await use(f); }, { auto: true }],
  modules: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ModulesFake((e) => cognito!.subOf(e)); await f.install(context); await use(f); }, { auto: true }],
  colours: [async ({ context, cognito }, use) => { if (ON_DEV) return use(null); const f = new ColourFake((e) => cognito!.subOf(e), CARDS); await f.install(context); await use(f); }, { auto: true }],
});

type World = { page: Page; signIn: SignInPage; cognito: CognitoFake | null; modules: ModulesFake | null; colours: ColourFake | null };
const pathOf = (page: Page) => new URL(page.url()).pathname;
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
const main = (page: Page) => page.locator('main');
const bar = (page: Page) => page.locator('pp-top-navigation');

/** Signs in (on the sign-in page the app already shows with `here`) and waits until the frame's top bar is drawn. */
async function enter(w: World, p: Who, opts: { here?: boolean } = {}): Promise<void> {
  if (w.cognito && w.cognito.subOf(p.email) === undefined) w.cognito.addAccount(p);
  w.modules?.assign(p.email, p.company);
  w.colours?.assign(p.email, p.company, fullName(p));
  if (opts.here) await expect(w.page, 'the app shows the sign-in page').toHaveURL(/\/sign-in(\?|$)/, { timeout: 15_000 });
  else await w.signIn.open();
  await w.signIn.signInAs({ email: p.email, password: PASSWORD });
  await expect(bar(w.page), `${p.givenName}'s frame is drawn`).toBeVisible({ timeout: 20_000 });
  await expect(main(w.page).locator('h1, h2').first()).toBeVisible({ timeout: 20_000 });
}
async function signOut(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await avatarButton(page).click();
  await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/\/sign-in/, { timeout: 15_000 });
}
async function openPage(page: Page): Promise<void> {
  await page.goto(SCREEN);
  await expect(page.getByRole('heading', { level: 1, name: W.page, exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(colourCard(page)).toBeVisible({ timeout: 15_000 });
}
const colourCard = (page: Page): Locator => main(page).locator('pp-card').filter({ has: page.getByRole('heading', { name: W.card, exact: true }) });
const field = (page: Page): Locator => colourCard(page).getByRole('textbox', { name: 'Accent colour', exact: true });
const saveButton = (page: Page) => colourCard(page).getByRole('button', { name: W.save, exact: true });
const resetButton = (page: Page) => colourCard(page).getByRole('button', { name: W.reset, exact: true });
const pane = (page: Page, theme: 'light' | 'dark'): Locator => colourCard(page).locator(`.pp-brand-preview__pane[data-theme="${theme}"]`);
const groupItems = (page: Page, heading: string): Promise<string[]> => page.locator('pp-side-navigation ul.pp-side-navigation__section').evaluateAll((uls, h) => {
  const ul = uls.find((u) => (u.querySelector('.pp-side-navigation__heading')?.textContent ?? '').trim() === h);
  return ul ? [...ul.querySelectorAll('a.pp-side-navigation__item')].map((a) => (a.querySelector('.pp-side-navigation__label')?.textContent ?? '').replace(/\s+/g, ' ').trim()) : [];
}, heading);
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** What a frame looks like now: the bar (class, colours), a primary button and a link drawn the way the design system draws them. */
type Look = { company: boolean; barBg: string; barText: string; button: string; link: string };
const look = (page: Page): Promise<Look> => page.evaluate(() => {
  const host = document.querySelector('main') ?? document.body;
  const b = document.createElement('button'); b.className = 'pp-button pp-button--primary'; b.textContent = 'probe';
  const a = document.createElement('a'); a.className = 'pp-link'; a.href = '#probe'; a.textContent = 'probe';
  host.append(b, a);
  const nav = document.querySelector('pp-top-navigation');
  const out = {
    company: !!nav?.classList.contains('pp-top-navigation--company'),
    barBg: nav ? getComputedStyle(nav).backgroundColor : '',
    barText: nav ? getComputedStyle(nav).color : '',
    button: getComputedStyle(b).backgroundColor,
    link: getComputedStyle(a).color,
  };
  b.remove(); a.remove();
  return out;
});
/** Every custom property any stylesheet declares, as the page's root resolves it now (lower case). */
const tokens = (page: Page): Promise<Record<string, string>> => page.evaluate(() => {
  const names = new Set<string>();
  const walk = (rules: CSSRuleList) => { for (const r of Array.from(rules)) { const st = (r as CSSStyleRule).style; if (st) for (const n of Array.from(st)) if (n.startsWith('--')) names.add(n); const inner = (r as CSSGroupingRule).cssRules; if (inner) walk(inner); } };
  for (const sheet of Array.from(document.styleSheets)) { try { walk(sheet.cssRules); } catch { /* another origin */ } }
  const cs = getComputedStyle(document.documentElement);
  return Object.fromEntries([...names].map((n) => [n, cs.getPropertyValue(n).trim().toLowerCase()]));
});
/** The names whose value differs between two readings. */
const differ = (a: Record<string, string>, b: Record<string, string>): string[] => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((n) => (a[n] ?? '') !== (b[n] ?? '')).sort();
const EVERYWHERE_TOKENS = ['--_company-header', '--_company-header-text', '--color-background-brand-bold', '--color-background-brand-bold-hovered', '--color-background-brand-bold-pressed', '--color-text-brand', '--color-link', '--color-link-pressed', '--color-link-visited'];
const HEADER_TOKENS = ['--_company-header', '--_company-header-text'];
/** Any style element holding a colour of the company (a style is not how the standard colour is ever drawn). */
const styleHolding = (page: Page, hexes: string[]): Promise<boolean> => page.evaluate((h) => [...document.querySelectorAll('style')].some((st) => h.some((x) => (st.textContent ?? '').toLowerCase().includes(x.toLowerCase()))), hexes);
const ALL_TEAL = ['00668D', '3B8DB6', '55A6D0', '00435E', '042D40', '6CBCE7'];

/** Remembers, in the page, every moment the company colour (or a word) showed: a style holding it, the root's tokens, the bar. In-app navigation keeps it. */
async function watch(page: Page, words: string[]): Promise<void> {
  await page.evaluate(([hexes, w]) => {
    const g = window as unknown as { __nh392: string[] };
    g.__nh392 = [];
    const note = (s: string) => { if (!g.__nh392.includes(s)) g.__nh392.push(s); };
    const look = () => {
      if ([...document.querySelectorAll('style')].some((st) => hexes!.some((x) => (st.textContent ?? '').toLowerCase().includes(x.toLowerCase())))) note('style');
      const rootCs = getComputedStyle(document.documentElement);
      for (const n of ['--color-background-brand-bold', '--_company-header', '--color-link']) if (hexes!.some((x) => rootCs.getPropertyValue(n).trim().toLowerCase() === `#${x.toLowerCase()}`)) note(`token ${n}`);
      const nav = document.querySelector('pp-top-navigation');
      if (nav && /rgb\(0, 102, 141\)|rgb\(59, 141, 182\)/.test(getComputedStyle(nav).backgroundColor)) note('bar');
      if (nav?.classList.contains('pp-top-navigation--company')) note('company bar class');
      const text = document.body?.textContent ?? '';
      for (const s of w!) if (text.includes(s)) note(`text ${s}`);
    };
    new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    setInterval(look, 25);
    look();
  }, [ALL_TEAL, words] as [string[], string[]]);
}
const seen = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { __nh392: string[] }).__nh392);
async function darkFor(page: Page, on: boolean): Promise<void> { await page.emulateMedia({ colorScheme: on ? 'dark' : 'light' }); }

test.describe('NH-392 the company colour on screen (1280 and 390)', () => {
  test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins (no dev test, D-392.12).');
  test.use({ actionTimeout: 15_000 });

  // ================================================================ AC-9
  test('AC-9 Everyone in the company sees it: with 00668D stored, HR, a manager, an employee and an Administrator each have a bar of that colour with white text, primary buttons and links of it (the dark partner in dark mode), the exact token values, and no other token changes', async ({ page, signIn, cognito, modules, colours }) => {
    const w = { page, signIn, cognito, modules, colours };
    await signIn.open();
    const baseLight = await tokens(page);
    await darkFor(page, true);
    const baseDark = await tokens(page);
    await darkFor(page, false);
    expect.soft(Object.keys(baseLight).length, 'the stylesheets declare many tokens').toBeGreaterThan(100);
    const t = SHADES[TEAL]!;
    const people: Array<[Who, string | null]> = [[P.hrA, null], [P.managerA, '/hire/mine'], [P.empA, null], [P.adminA, null]];
    for (const [p, goTo] of people) {
      await forgetSignIn(page);
      await enter(w, p);
      if (goTo) { await page.goto(goTo); await expect(bar(page)).toBeVisible({ timeout: 20_000 }); await expect(main(page).locator('h1, h2').first()).toBeVisible({ timeout: 20_000 }); }
      const who_ = `${p.givenName} (${p.groups.join(', ')}) at ${pathOf(page)}`;
      await expect.poll(async () => (await look(page)).barBg, { message: `${who_}: the bar takes the company colour`, timeout: 15_000 }).toBe(rgb(t.light.header));
      const l = await look(page);
      expect.soft(l.company, `${who_}: the bar is in company-colour mode`).toBe(true);
      expect.soft(l.barText, `${who_}: white text on the bar`).toBe(rgb(t.light.header_text));
      expect.soft(l.button, `${who_}: a primary button`).toBe(rgb(t.light.bold));
      expect.soft(l.link, `${who_}: a link`).toBe(rgb(t.light.bold));
      const tl = await tokens(page);
      expect.soft(differ(baseLight, tl).filter((n) => !EVERYWHERE_TOKENS.includes(n)), `${who_}: no token but the nine moves (mint, agent, status, focus ring, borders stay)`).toEqual([]);
      expect.soft([tl['--color-background-brand-bold'], tl['--color-background-brand-bold-hovered'], tl['--color-background-brand-bold-pressed']], `${who_}: bold, hovered, pressed`).toEqual(['#00668d', '#00435e', '#042d40']);
      expect.soft([tl['--color-text-brand'], tl['--color-link'], tl['--color-link-pressed'], tl['--color-link-visited']], `${who_}: light text and link are bold; pressed and visited are hovered`).toEqual(['#00668d', '#00668d', '#00435e', '#00435e']);
      expect.soft([tl['--_company-header'], tl['--_company-header-text']], `${who_}: header and its text`).toEqual(['#00668d', '#ffffff']);
      // Dark: the device is in dark mode.
      await darkFor(page, true);
      await expect.poll(async () => (await look(page)).barBg, { message: `${who_}: dark bar`, timeout: 10_000 }).toBe(rgb(t.dark.header));
      const d = await look(page);
      expect.soft(d.company, `${who_}: dark, company mode`).toBe(true);
      expect.soft(d.barText, `${who_}: dark bar text`).toBe(rgb(t.dark.header_text));
      expect.soft(d.button, `${who_}: dark primary button is the dark partner`).toBe(rgb(t.dark.bold));
      expect.soft(d.link, `${who_}: dark link is the stored dark hovered`).toBe(rgb(t.dark.hovered));
      const td = await tokens(page);
      expect.soft(differ(baseDark, td).filter((n) => !EVERYWHERE_TOKENS.includes(n)), `${who_}: dark, no other token moves`).toEqual([]);
      expect.soft([td['--color-background-brand-bold'], td['--color-background-brand-bold-hovered'], td['--color-background-brand-bold-pressed']], `${who_}: dark bold, hovered, pressed`).toEqual(['#3b8db6', '#55a6d0', '#6cbce7']);
      expect.soft([td['--color-text-brand'], td['--color-link'], td['--color-link-pressed'], td['--color-link-visited']], `${who_}: dark text and link are hovered; pressed and visited are pressed`).toEqual(['#55a6d0', '#55a6d0', '#6cbce7', '#6cbce7']);
      expect.soft([td['--_company-header'], td['--_company-header-text']], `${who_}: dark header and its text`).toEqual(['#3b8db6', '#1b1640']);
      await darkFor(page, false);
    }
    // The yellow: the bar is yellow with ink text; buttons and links keep the standard violet, in both themes.
    colours!.cards.A.colour = YELLOW;
    await forgetSignIn(page);
    await enter(w, P.hrA);
    const y = SHADES[YELLOW]!;
    await expect.poll(async () => (await look(page)).barBg, { message: 'the yellow bar', timeout: 15_000 }).toBe(rgb(y.light.header));
    const yl = await look(page);
    expect.soft(yl.barText, 'ink text on the yellow bar').toBe(rgb(y.light.header_text));
    expect.soft(yl.button, 'the primary button keeps the standard violet').toBe(VIOLET.light);
    expect.soft(yl.link, 'links keep the standard violet').toBe(VIOLET.light);
    const ty = await tokens(page);
    expect.soft(differ(baseLight, ty), 'only the two header values move').toEqual(HEADER_TOKENS.slice().sort());
    await darkFor(page, true);
    await expect.poll(async () => (await look(page)).barBg, { message: 'the yellow bar in dark', timeout: 10_000 }).toBe(rgb(y.dark.header));
    const yd = await look(page);
    expect.soft(yd.button, 'dark: the primary button keeps the standard dark violet').toBe(VIOLET.dark);
    expect.soft(differ(baseDark, await tokens(page)), 'dark: only the two header values move').toEqual(HEADER_TOKENS.slice().sort());
  });

  // ================================================================ AC-10
  test('AC-10 Only that company, and gone at sign-out: company B sees today\'s bar and buttons; after A signs out, on the sign-in page, with B\'s own read held back, on the public home and on the signed-in feedback page no company colour is ever drawn', async ({ page, signIn, cognito, modules, colours }) => {
    const w = { page, signIn, cognito, modules, colours };
    await signIn.open();
    const baseLight = await tokens(page);
    // Company B: no colour, so exactly today's.
    await enter(w, P.hrB);
    await expect.poll(() => colours!.companyReads().length, { message: 'B\'s frame has read "my company"' }).toBeGreaterThan(0);
    await expect(page.locator('pp-top-navigation')).toContainText(NAMES.B, { timeout: 15_000 });
    const b = await look(page);
    expect.soft(b.company, 'B: the bar is not in company mode').toBe(false);
    expect.soft(b.button, 'B: the standard button').toBe(VIOLET.light);
    expect.soft(differ(baseLight, await tokens(page)), 'B: no token differs from the sign-in page').toEqual([]);
    expect.soft(await styleHolding(page, ALL_TEAL), 'B: no company colour style').toBe(false);
    await signOut(page);
    // A signs in, shows the colour, signs out.
    await enter(w, P.hrA);
    await expect.poll(async () => (await look(page)).barBg, { message: 'A\'s bar takes the colour', timeout: 15_000 }).toBe(rgb(TEAL));
    expect.soft(await styleHolding(page, ALL_TEAL), 'A: the colour is drawn by one style').toBe(true);
    await signOut(page);
    await watch(page, []);
    expect.soft(await styleHolding(page, ALL_TEAL), 'the sign-in page after A signs out: no company colour style').toBe(false);
    expect.soft(differ(baseLight, await tokens(page)), 'the sign-in page after A signs out: every token is the standard one').toEqual([]);
    // B signs in while B's own read is held back.
    colours!.companyMode = 'hold';
    await enter(w, P.hrB, { here: true });
    await expect.poll(() => colours!.heldCount('company'), { message: 'B\'s read is on its way' }).toBe(1);
    await page.waitForTimeout(400);
    expect.soft((await look(page)).company, 'B, read held back: the bar is not in company mode').toBe(false);
    expect.soft(await styleHolding(page, ALL_TEAL), 'B, read held back: no company colour style').toBe(false);
    colours!.release('company');
    await expect.poll(() => colours!.companyReads().length, { message: 'B\'s read answered' }).toBeGreaterThan(2);
    await expect(page.locator('pp-top-navigation')).toContainText(NAMES.B, { timeout: 15_000 });
    expect.soft(await seen(page), 'at no moment from the sign-out on did A\'s colour show').toEqual([]);
    await signOut(page);
    // The public home, signed out.
    await page.goto('/');
    await expect(page.locator('body')).toBeVisible();
    expect.soft(await styleHolding(page, ALL_TEAL), 'the public home, signed out: no company colour style').toBe(false);
    expect.soft(differ(baseLight, await tokens(page)).filter((n) => n.startsWith('--color-') || n.startsWith('--_company')), 'the public home, signed out: the standard tokens').toEqual([]);
    // A signed-in A person opens the public home and the feedback page that has no frame.
    await enter(w, P.hrA);
    await expect.poll(async () => (await look(page)).barBg, { timeout: 15_000 }).toBe(rgb(TEAL));
    // Walk to a public page inside the app (no reload), so the colour read for A is still held.
    await page.evaluate(() => { history.pushState({}, '', '/trust'); window.dispatchEvent(new PopStateEvent('popstate')); });
    await expect(page.locator('pp-top-navigation')).toHaveCount(0, { timeout: 10_000 });
    expect(pathOf(page), 'the public page stays where it is').toBe('/trust');
    expect.soft(await styleHolding(page, ALL_TEAL), 'signed in, on a public page: no company colour style').toBe(false);
    expect.soft(differ(baseLight, await tokens(page)).filter((n) => n.startsWith('--color-') || n.startsWith('--_company')), 'signed in, on a public page: the standard tokens').toEqual([]);
    await page.goto('/hire/feedback/int_nh392_none');
    await page.waitForLoadState('networkidle');
    if (!(await bar(page).count())) expect.soft(await styleHolding(page, ALL_TEAL), 'the signed-in feedback page has no frame: no company colour style').toBe(false);
  });

  test('AC-10 A late save answer: A saves 00668D with the answer held back, signs out, B signs in (B\'s read held back too), then A\'s 200 arrives: B\'s frame never shows the colour on a bar, button or link, no company style is in the page, and no "Accent colour saved" flag shows', async ({ page, signIn, cognito, modules, colours }) => {
    const w = { page, signIn, cognito, modules, colours };
    colours!.cards.A.colour = null;
    await enter(w, P.adminA);
    await openPage(page);
    await expect(field(page)).toHaveValue('');
    await field(page).fill(TEAL);
    colours!.writeMode = 'hold';
    await saveButton(page).click();
    await expect.poll(() => colours!.heldCount('write'), { message: 'A\'s save is on its way' }).toBe(1);
    await signOut(page);
    await watch(page, [W.saved]);
    colours!.companyMode = 'hold';
    await enter(w, P.adminB, { here: true });
    await expect.poll(() => colours!.heldCount('company'), { message: 'B\'s read is on its way too' }).toBe(1);
    colours!.release('write');
    await expect.poll(() => colours!.patches()[0]?.status, { message: 'A\'s save was answered 200' }).toBe(200);
    await page.waitForTimeout(800);
    expect.soft(await seen(page), 'the colour and the flag never showed').toEqual([]);
    expect.soft((await look(page)).company, 'B\'s bar is not in company mode').toBe(false);
    colours!.release('company');
    await expect(page.locator('pp-top-navigation')).toContainText(NAMES.B, { timeout: 15_000 });
    await page.waitForTimeout(500);
    const l = await look(page);
    expect.soft([l.company, l.button, l.link], 'B: standard bar, button and link').toEqual([false, VIOLET.light, VIOLET.light]);
    expect.soft(await styleHolding(page, ALL_TEAL), 'no company colour style').toBe(false);
    await expect(page.getByText(W.saved, { exact: true }), 'no saved flag').toHaveCount(0);
    expect.soft(await seen(page), 'still nothing seen').toEqual([]);
  });

  test('AC-10 A late "my company" answer: A\'s read (colour 00668D) is held back, A signs out, B signs in and is answered at once, then A\'s answer arrives: B\'s frame never shows A\'s colour on a bar, button or link, and no company style holds 00668D', async ({ page, signIn, cognito, modules, colours }) => {
    const w = { page, signIn, cognito, modules, colours };
    colours!.companyMode = 'hold';
    await enter(w, P.hrA);
    await expect.poll(() => colours!.heldCount('company'), { message: 'A\'s read is on its way' }).toBe(1);
    await signOut(page);
    await watch(page, []);
    colours!.companyMode = 'ok';
    await enter(w, P.hrB, { here: true });
    await expect(page.locator('pp-top-navigation')).toContainText(NAMES.B, { timeout: 15_000 });
    expect.soft((await look(page)).company, 'B\'s bar is not in company mode').toBe(false);
    colours!.release('company');
    await expect.poll(() => colours!.heldCount('company'), { message: 'A\'s answer was let go' }).toBe(0);
    await page.waitForTimeout(800);
    const l = await look(page);
    expect.soft([l.company, l.button, l.link], 'B: standard bar, button and link').toEqual([false, VIOLET.light, VIOLET.light]);
    expect.soft(await styleHolding(page, ALL_TEAL), 'no company colour style').toBe(false);
    expect.soft(await seen(page), 'A\'s colour never showed').toEqual([]);
    await expect(page.locator('pp-top-navigation')).toContainText(NAMES.B);
  });

  // ================================================================ AC-11
  test('AC-11 The page: an Administrator has "Logo and colour" second in Settings (after Company) in the Admin frame and in the HR frame when also HR; it opens /admin/logo-and-colour with the heading, the tab "Logo and colour · {company}" and a "Colour" card; HR, manager, employee and a guest see no entry, are sent away and make no details call', async ({ page, signIn, cognito, modules, colours }) => {
    const w = { page, signIn, cognito, modules, colours };
    for (const p of [P.adminA, P.adminHrA]) {
      await forgetSignIn(page);
      await enter(w, p);
      await openNav(page);
      const settings = await groupItems(page, 'Settings');
      // Child lock nh-397-page (NH-397 step B, MT-11): "Set-up" is first in Settings, so Company and Logo and colour follow it.
      expect.soft(settings.slice(1, 3), `${p.givenName}: Company, then Logo and colour (after Set-up): ${settings.join(', ')}`).toEqual(['Company', W.page]);
      expect.soft(settings.filter((l) => l === W.page), `${p.givenName}: one entry`).toHaveLength(1);
      expect.soft(settings, `${p.givenName}: Ask Batsi stays`).toContain('Ask Batsi');
      const entry = navItems(page).filter({ hasText: /^\s*Logo and colour\s*$/ });
      await expect(entry).toHaveAttribute('href', SCREEN);
      await entry.click();
      await expect.poll(() => pathOf(page)).toBe(SCREEN);
      await expect(page.getByRole('heading', { level: 1, name: W.page, exact: true })).toBeVisible();
      await expect(colourCard(page)).toBeVisible();
      await expect.poll(() => page.title(), { message: 'the tab names the page and the company' }).toBe(`${W.page} · ${A_NAME}`);
      await expect(main(page)).not.toContainText(PRODUCT);
      await openNav(page);
      await expect(navItems(page).filter({ hasText: /^\s*Logo and colour\s*$/ }), 'the menu marks it as the page').toHaveAttribute('aria-current', 'page');
    }
    for (const p of [P.hrA, P.managerA, P.empA, P.guestHrA]) {
      await forgetSignIn(page);
      colours!.calls.length = 0;
      await enter(w, p);
      await openNav(page).catch(() => undefined);
      const all = [...(await groupItems(page, 'Settings')), ...(await navItems(page).allInnerTexts())].join('|');
      expect.soft(all, `${p.givenName} (${p.groups.join(', ')}): no entry`).not.toContain(W.page);
      await page.goto(SCREEN);
      await expect.poll(() => pathOf(page), { message: `${p.givenName}: sent away from the page` }).not.toBe(SCREEN);
      await expect(page.getByRole('heading', { name: W.page, exact: true })).toHaveCount(0);
      expect.soft(colours!.calls.filter((c) => c.path.endsWith(DETAILS)).length, `${p.givenName}: no details call`).toBe(0);
    }
  });

  // ================================================================ AC-12
  test('AC-12 Save from the page: the field shows what is stored; Save sends exactly { version, colour } and the Administrator\'s own bar changes at once with no "my company" read; "Use the standard colour" sends nothing and shows the standard in both previews, then Save sends colour null; a half-typed value sends nothing', async ({ page, signIn, cognito, modules, colours }) => {
    const w = { page, signIn, cognito, modules, colours };
    colours!.cards.A.colour = null;
    colours!.cards.A.version = 3;
    await enter(w, P.adminA);
    await openPage(page);
    await expect(field(page), 'nothing stored: the field is empty').toHaveValue('');
    await page.waitForLoadState('networkidle');
    expect.soft(colours!.gets().length, 'opening the page reads the details once').toBe(1);
    await expect(colourCard(page).getByText(W.standard, { exact: true })).toBeVisible();
    expect.soft((await look(page)).company, 'no colour: the standard bar').toBe(false);
    const reads = colours!.companyReads().length;
    await field(page).fill('00668d');
    await expect(colourCard(page).getByText(/^Passes\. 6\.3 to 1 on white/)).toBeVisible();
    await saveButton(page).click();
    await expect.poll(() => colours!.patches().length, { message: 'one save' }).toBe(1);
    const sent = colours!.patches()[0]!;
    expect.soft(JSON.parse(sent.rawBody ?? 'null'), 'the body is exactly { version, colour }').toEqual({ version: 3, colour: TEAL });
    expect.soft(Object.keys(JSON.parse(sent.rawBody ?? '{}')).sort(), 'no verdict, no shades, no company id').toEqual(['colour', 'version']);
    await expect(page.getByText(W.saved, { exact: true }), 'the saved flag').toBeVisible();
    await expect.poll(async () => (await look(page)).barBg, { message: 'the bar changes at once', timeout: 5_000 }).toBe(rgb(TEAL));
    const l = await look(page);
    expect.soft([l.button, l.link], 'buttons and links too').toEqual([rgb(TEAL), rgb(TEAL)]);
    expect.soft(colours!.companyReads().length, 'no new "my company" read').toBe(reads);
    await expect(field(page)).toHaveValue(TEAL);
    // Use the standard colour: the field empties, nothing is sent, the frame stays, both previews show the standard violet.
    await resetButton(page).click();
    await expect(field(page)).toHaveValue('');
    await page.waitForTimeout(300);
    expect.soft(colours!.patches().length, 'Use the standard colour sends nothing').toBe(1);
    expect.soft((await look(page)).barBg, 'and the frame keeps the colour until Save').toBe(rgb(TEAL));
    const btn = (theme: 'light' | 'dark') => pane(page, theme).locator('.pp-brand-preview__button').evaluate((e) => getComputedStyle(e).backgroundColor);
    expect.soft(await btn('light'), 'the light preview shows the standard violet, not the company colour').toBe(VIOLET.light);
    expect.soft(await btn('dark'), 'the dark preview shows the standard violet, not the company colour').toBe(VIOLET.dark);
    const hdr = (theme: 'light' | 'dark') => pane(page, theme).locator('.pp-brand-preview__header').evaluate((e) => getComputedStyle(e).backgroundColor);
    expect.soft(await hdr('light'), 'the light preview header is not the company colour').not.toBe(rgb(TEAL));
    expect.soft(await hdr('dark'), 'the dark preview header is not the company colour').not.toBe(rgb(SHADES[TEAL]!.dark.header));
    await saveButton(page).click();
    await expect.poll(() => colours!.patches().length).toBe(2);
    expect.soft(JSON.parse(colours!.patches()[1]!.rawBody ?? 'null'), 'Save then sends colour null').toEqual({ version: 4, colour: null });
    await expect.poll(async () => (await look(page)).company, { message: 'the bar goes back to standard at once', timeout: 5_000 }).toBe(false);
    expect.soft(await styleHolding(page, ALL_TEAL), 'no company style is left').toBe(false);
    expect.soft(colours!.companyReads().length, 'still no new "my company" read').toBe(reads);
    // A half-typed value sends nothing and wipes nothing.
    await field(page).fill(TEAL);
    await saveButton(page).click();
    await expect.poll(() => colours!.patches().length).toBe(3);
    await expect.poll(async () => (await look(page)).barBg).toBe(rgb(TEAL));
    await field(page).fill('0066');
    await expect(colourCard(page).getByText(W.six, { exact: true }), 'the part\'s own line stays').toBeVisible();
    await saveButton(page).click();
    await page.waitForTimeout(500);
    expect.soft(colours!.patches().length, 'half-typed: no save is sent').toBe(3);
    expect.soft(colours!.cards.A.colour, 'half-typed: the stored colour is unchanged').toBe(TEAL);
    expect.soft((await look(page)).barBg, 'half-typed: the frame keeps the colour').toBe(rgb(TEAL));
    // The yellow: header only, with the real search for a darker amber.
    await field(page).fill(YELLOW);
    await expect(colourCard(page).getByText(/Saved for your logo area and header/)).toBeVisible();
    await expect(colourCard(page).getByText(`For buttons too, try ${AMBER}, a darker amber`)).toBeVisible();
    await colourCard(page).getByRole('button', { name: `Use ${AMBER}`, exact: true }).click();
    await expect(field(page)).toHaveValue(AMBER);
    await saveButton(page).click();
    await expect.poll(() => colours!.patches().length).toBe(4);
    expect.soft(JSON.parse(colours!.patches()[3]!.rawBody ?? 'null'), 'the amber is saved').toEqual({ version: 6, colour: AMBER });
    await expect.poll(async () => (await look(page)).button, { message: 'everywhere: the button takes the amber' }).toBe(rgb(AMBER));
  });

  test('AC-12 When it goes wrong: a 409 shows the latest colour and "Someone else changed this. Here is the latest."; a 500 shows "This could not be saved. Your changes are still here. Try again." and keeps the typing and the frame; a failed load shows its words and Try again, which reads again', async ({ page, signIn, cognito, modules, colours }) => {
    const w = { page, signIn, cognito, modules, colours };
    colours!.cards.A.colour = TEAL;
    await enter(w, P.adminA);
    await openPage(page);
    await expect(field(page)).toHaveValue(TEAL);
    colours!.changeElsewhere('A', YELLOW);
    await field(page).fill(AMBER);
    await saveButton(page).click();
    await expect(main(page).getByText(W.changed, { exact: true }), 'the 409 line').toBeVisible();
    await expect(field(page), 'the field takes the latest colour').toHaveValue(YELLOW);
    expect.soft(colours!.cards.A.colour, 'nothing was overwritten').toBe(YELLOW);
    expect.soft((await look(page)).barBg, 'the frame did not change').toBe(rgb(TEAL));
    colours!.writeMode = 'fail';
    await field(page).fill(AMBER);
    await saveButton(page).click();
    await expect(main(page).getByText(W.failed, { exact: true }), 'the 500 line').toBeVisible();
    await expect(field(page), 'the typing stays').toHaveValue(AMBER);
    expect.soft((await look(page)).barBg, 'the frame did not change').toBe(rgb(TEAL));
    await expect(main(page)).not.toContainText(/Something went wrong|CHANGED|NOT_ALLOWED/);
    colours!.writeMode = 'ok';
    // A failed load.
    colours!.readMode = 'fail';
    await page.goto(SCREEN);
    const again = main(page).getByRole('button', { name: W.tryAgain, exact: true });
    await expect(main(page).getByText(W.loadFail, { exact: true })).toBeVisible();
    await expect(again).toBeVisible();
    await expect(main(page)).not.toContainText(/Something went wrong/);
    colours!.readMode = 'ok';
    const before = colours!.gets().length;
    await again.click();
    await expect(field(page)).toHaveValue(YELLOW);
    expect.soft(colours!.gets().length - before, 'Try again reads once more').toBe(1);
    await expect(main(page).getByText(W.loadFail, { exact: true })).toHaveCount(0);
  });

  // ================================================================ AC-13
  test('AC-13 The Company page\'s Changes list shows a colour line with the sentences: set, changed, removed (the field word is "colour", the values the hex as stored)', async ({ page, signIn, cognito, modules, colours }) => {
    await enter({ page, signIn, cognito, modules, colours }, P.adminA);
    await page.goto('/admin/company');
    const changes = main(page).locator('pp-card').filter({ has: page.getByRole('heading', { name: 'Changes', exact: true }) });
    await expect(changes).toBeVisible({ timeout: 15_000 });
    const lines = () => changes.locator('li').evaluateAll((lis) => lis.map((li) => {
      const t = (x: string | null | undefined) => (x ?? '').replace(/\s+/g, ' ').trim();
      const strong = t(li.querySelector('strong')?.textContent);
      const whole = t(li.querySelector('.pp-audit-event__sentence')?.textContent ?? li.querySelector('summary')?.textContent);
      return [strong, whole.startsWith(strong) ? whole.slice(strong.length).trim() : whole];
    }));
    await expect.poll(async () => (await lines()).length).toBe(4);
    expect(await lines(), 'removed, changed, set, then the created line').toEqual([
      ['Nomsa Dlamini', 'removed the colour'],
      ['An Administrator', `changed the colour from "${TEAL}" to "${YELLOW}"`],
      ['Nomsa Dlamini', `set the colour to "${TEAL}"`],
      ['Naleko', `created ${A_NAME} after the onboarding call`],
    ]);
  });

  // ================================================================ AC-14
  test('AC-14 Safe values only: a "my company" answer carrying a shade that is not six hex characters (markup, a word, a short one, a wrong verdict) puts nothing of it in the page\'s styles, leaves the page drawn and the frame at the standard colour', async ({ page, signIn, cognito, modules, colours }) => {
    const w = { page, signIn, cognito, modules, colours };
    const t = SHADES[TEAL]!;
    const make = (patch: (c: { use: string; light: Record<string, string>; dark: Record<string, string> }) => void) => { const c = structuredClone({ use: t.use as string, light: t.light, dark: t.dark }); patch(c); return c; };
    const bad: Array<[string, unknown]> = [
      ['header with markup', make((c) => { c.light['header'] = '00668D;}body{display:none'; })],
      ['dark hovered with markup', make((c) => { c.dark['hovered'] = '55A6D0;}*{display:none}'; })],
      ['a word', make((c) => { c.light['bold'] = 'red'; })],
      ['a short one', make((c) => { c.light['pressed'] = '0066'; })],
      ['a missing one', make((c) => { delete c.dark['bold']; })],
      ['another verdict', make((c) => { c.use = 'everywhere;}body{display:none'; })],
    ];
    await enter(w, P.hrA);
    // First the good answer, so a build that draws nothing at all cannot pass this test.
    await expect.poll(async () => (await look(page)).barBg, { message: 'the good answer is drawn', timeout: 15_000 }).toBe(rgb(TEAL));
    for (const [what, raw] of bad) {
      colours!.rawColour.A = raw;
      await page.reload();
      await expect(bar(page), `${what}: the frame is drawn`).toBeVisible({ timeout: 20_000 });
      await expect.poll(() => colours!.companyReads().length, { message: `${what}: read again` }).toBeGreaterThan(0);
      await expect(page.locator('pp-top-navigation')).toContainText(A_NAME, { timeout: 15_000 });
      await page.waitForTimeout(300);
      expect.soft(await styleHolding(page, ['display:none', '00668D;', '55A6D0;', 'everywhere;']), `${what}: nothing of it is in a style`).toBe(false);
      expect.soft(await page.evaluate(() => getComputedStyle(document.body).display), `${what}: the page is still drawn`).not.toBe('none');
      const l = await look(page);
      expect.soft([l.company, l.button, l.link], `${what}: standard bar, button and link`).toEqual([false, VIOLET.light, VIOLET.light]);
    }
  });

  // ================================================================ AC-15
  test('AC-15 Phone and access: at 390 the heading, the field and both buttons (and Use {hex}, Try again) are visible and not under the top bar, the previews do not push the page sideways, and axe finds no serious or critical issue on the page in every state and on HR pages with each colour', async ({ page, signIn, cognito, modules, colours }) => {
    const w = { page, signIn, cognito, modules, colours };
    const fits = async (l: Locator, what: string) => {
      await l.scrollIntoViewIfNeeded();
      await expect(l, `${what}: visible`).toBeVisible();
      const b = (await l.boundingBox())!;
      const t = isPhone(page) ? (await bar(page).boundingBox())! : { y: 0, height: 0 };
      expect(b.y, `${what}: not under the top bar`).toBeGreaterThanOrEqual(t.y + t.height - 1);
      expect(b.x + b.width, `${what}: inside the screen`).toBeLessThanOrEqual((page.viewportSize()?.width ?? 1280) + 1);
      expect(b.x, `${what}: inside the screen`).toBeGreaterThanOrEqual(-1);
    };
    const serious = async (what: string, include = 'main') => {
      const r = await new AxeBuilder({ page }).include(include).analyze();
      expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.impact}: ${v.id} ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`), `axe, ${what}`).toEqual([]);
    };
    colours!.cards.A.colour = null;
    await enter(w, P.adminA);
    await openPage(page);
    await fits(page.getByRole('heading', { level: 1, name: W.page, exact: true }), 'heading');
    await fits(page.getByRole('heading', { name: W.card, exact: true }), 'card heading');
    await fits(field(page), 'field');
    await fits(saveButton(page), 'Save accent colour');
    await fits(resetButton(page), 'Use the standard colour');
    expect(await sideways(page), 'nothing scrolls sideways (not set)').toBeLessThanOrEqual(0);
    await serious('not set');
    await field(page).fill(TEAL);
    await expect(colourCard(page).getByText(/^Passes\./)).toBeVisible();
    await fits(saveButton(page), 'Save accent colour (passes)');
    expect(await sideways(page), 'nothing scrolls sideways (passes)').toBeLessThanOrEqual(0);
    await serious('passes');
    await field(page).fill(YELLOW);
    const use = colourCard(page).getByRole('button', { name: `Use ${AMBER}`, exact: true });
    await fits(use, `Use ${AMBER}`);
    await fits(saveButton(page), 'Save accent colour (header only)');
    await fits(resetButton(page), 'Use the standard colour (header only)');
    expect(await sideways(page), 'nothing scrolls sideways (header only)').toBeLessThanOrEqual(0);
    await serious('header only');
    colours!.writeMode = 'fail';
    await field(page).fill(TEAL);
    await saveButton(page).click();
    await expect(main(page).getByText(W.failed, { exact: true })).toBeVisible();
    await fits(main(page).getByText(W.failed, { exact: true }), 'the error line');
    await serious('error');
    colours!.writeMode = 'ok';
    colours!.readMode = 'fail';
    await page.goto(SCREEN);
    const again = main(page).getByRole('button', { name: W.tryAgain, exact: true });
    await fits(again, 'Try again');
    await serious('could not load');
    colours!.readMode = 'ok';
    // HR pages with each colour (the bar's text included).
    for (const hex of [TEAL, YELLOW]) {
      colours!.cards.A.colour = hex;
      await forgetSignIn(page);
      await enter(w, P.hrA);
      await expect.poll(async () => (await look(page)).barBg, { timeout: 15_000 }).toBe(rgb(SHADES[hex]!.light.header));
      await serious(`an HR page with ${hex}: the bar`, 'pp-top-navigation');
      await serious(`an HR page with ${hex}: the page`, 'main');
      expect(await sideways(page), `an HR page with ${hex}: nothing scrolls sideways`).toBeLessThanOrEqual(0);
    }
  });
});
