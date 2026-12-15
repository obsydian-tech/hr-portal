import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { load as yamlLoad } from 'js-yaml';
import { blocks, stripComments, tfFiles } from './support/infra-harness';
import { ON_DEV, expect, test } from './support/fixtures';
import { forgetSignIn } from './support/sign-in-again';
import {
  A, B, HANDLER, MAIL, NAME, NOW, OPERATOR, PERSON, SHARED, SUB, TENANTS, after, awsCalls, card, cardOf, cardRow, changesOf, claims, created, details, everything,
  historyOf, read, rows, runFile, same, save, world, writes, type Row, type Run, type World,
} from './support/nh-391/world';
import { REPO } from './support/infra-harness';
import { call as companyCall } from './support/nh-388/world';
import { authorizer as b388Authorizer, reader as b388Reader, run as b388Run, runFile as b388RunFile, rowsOf as b388RowsOf, tokenOf as b388TokenOf, world as b388World, EMP, STAFF } from './support/nh-388-b/world';
import { httpEvent } from './support/ten-02/lambda-harness';
import { CAND, COMPANY_A, K4, P, SECRET, W, book, emailsOf, withPanel, world as int04World } from './support/int-04/world';

/**
 * NH-391 (MT-05) step A, lock nh-391: the company details server. Spec: onboarding-cards/specs/NH-391.md step A, AC-A1 to AC-A14
 * (spec check round 2 passed). Contract the tests pin beyond the spec's words: cards/nh-391.md.
 *
 * Every criterion but AC-A14 runs the real manageCompany handler (and, for AC-A10/AC-A11, the real handlers that carry the name)
 * once each in a fresh Node process against a fake AWS (support/nh-391/world.ts), or reads files and runs the permission checks.
 * Nothing reaches AWS, Postmark or any AI. They run once, at 1280, before merge. AC-A14 is the one dev test (real role, key, table,
 * sign-in and a second company), once per dev run at desktop.
 * Company A is "Kestrel Freight (Pty) Ltd" (founding), B "Umoya Water Co". The clock of every run is 14 Dec 2026 08:00 UTC.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers or reads files.');
const T = (n = 3) => test.setTimeout(n * 60_000);
const say = (r: Run): string => `${r.status} ${r.raw.slice(0, 400)}${r.error ? ` threw ${r.error.name}: ${r.error.message.slice(0, 600)}` : ''}`;
const FIELDS = ['name', 'country', 'registration_number', 'address', 'size'] as const;
const LINE_SK = /^HISTORY#2026-12-14T08:00:00\.000Z#[0-9A-HJKMNP-TV-Z]{26}$/;
const NO_CALL = (r: Run) => awsCalls(r).map((c) => `${c.service}:${c.op}`);
const dynamoOps = (r: Run) => r.calls.filter((c) => c.service === 'dynamodb').map((c) => c.op);
const cardWithout = (c: Record<string, any> | undefined, ...keys: string[]) => Object.fromEntries(Object.entries(c ?? {}).filter(([k]) => !keys.includes(k)));
const s = (v: string) => ({ S: v });
/** A company A card that already holds every detail and version 2. */
const fullA = (over: Row = {}): Row => card(A, NAME.A, {
  founding: { BOOL: true }, modules: { SS: ['onboarding', 'recruitment'] }, created_by: s(OPERATOR), how: s('naleko-script'),
  registration_number: s('2019/123456/07'), address: s('12 Harbour Road, Durban'), size: s('SMALL'), details_version: { N: '2' }, ...over,
});

/** The attribute names the card Update of a run's transaction sets or removes (the #names put back). */
function updatePaths(r: Run): string[] {
  const upd = writes(r).flatMap((c) => (c.input?.TransactItems ?? []) as any[]).map((i) => i.Update).find(Boolean)
    ?? writes(r).find((c) => c.op === 'UpdateItem')?.input;
  if (!upd) return [];
  const names = (upd.ExpressionAttributeNames ?? {}) as Record<string, string>;
  const expr = String(upd.UpdateExpression ?? '');
  const out: string[] = [];
  for (const m of expr.matchAll(/\b(SET|REMOVE|ADD|DELETE)\s+([\s\S]*?)(?=\s+\b(?:SET|REMOVE|ADD|DELETE)\b\s|$)/g)) {
    let depth = 0; let cur = ''; const parts: string[] = [];
    for (const ch of m[2]!) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch; }
    parts.push(cur);
    for (const p of parts) {
      const left = (m[1] === 'SET' ? p.split('=')[0]! : p.trim().split(/\s+/)[0]!).trim();
      out.push(left.split(/[.[]/)[0]!.replace(/#[\w]+/g, (n) => names[n] ?? n));
    }
  }
  return [...new Set(out)].sort();
}

test.describe('NH-391 step A: company details server (runs the handler once, at 1280)', () => {
  test('AC-A1 Read: an Administrator of A gets exactly { details (the five keys, codes, null when missing), version (0 when none), history }, Cache-Control private, no-store; one consistent read of A\'s card', () => {
    once(); T();
    const r = read();
    expect(r.status, say(r)).toBe(200);
    expect(Object.keys(r.body ?? {}).sort(), 'exactly details, version and history').toEqual(['details', 'history', 'version']);
    expect(r.body.details, 'the five keys, null for one the card lacks, country as its code').toEqual({ name: NAME.A, country: 'ZA', registration_number: null, address: null, size: null });
    expect(r.body.version, 'a card with no details_version is version 0').toBe(0);
    expect(Array.isArray(r.body.history), 'history is a list').toBe(true);
    const headers = Object.fromEntries(Object.entries(r.response?.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    expect.soft(headers['cache-control'], 'Cache-Control').toBe('private, no-store');
    const gets = r.calls.filter((c) => c.service === 'dynamodb' && c.op === 'GetItem');
    expect.soft(gets.length, 'one GetItem').toBe(1);
    expect.soft(gets[0]?.input?.Key, 'of A\'s card').toEqual({ pk: s(`TENANT#${A}`), sk: s('PROFILE') });
    expect.soft(gets[0]?.input?.ConsistentRead, 'consistent').toBe(true);
    expect.soft(writes(r).length, 'a read writes nothing').toBe(0);
    // A card that holds every detail and a version answers them as stored (size as its code).
    const full = read({}, { world: world({ cardA: fullA() }) });
    expect.soft(full.body?.details, 'every detail as stored').toEqual({ name: NAME.A, country: 'ZA', registration_number: '2019/123456/07', address: '12 Harbour Road, Durban', size: 'SMALL' });
    expect.soft(full.body?.version, 'the card\'s details_version').toBe(2);
  });

  test('AC-A2 Save each field alone and all five at once: 200 with the new values and version + 1; the card holds the cleaned values; clearing removes; every other attribute of the card is byte-equal', () => {
    once(); T(4);
    // The byte-equal card carries colour and logo keys (NH-392/NH-393 will add them) and every attribute a card can hold today.
    const planted = fullA({
      colour: s('00668D'), colour_use: s('BAR_AND_BUTTONS'), colour_shades: { M: { light: { S: '00668D' } } }, logo_key: s('logos/a.png'),
      created_at: s('2026-10-01T08:00:00.000Z'), created_by: s(OPERATOR), how: s('naleko-script'), status: s('ACTIVE'),
    });
    const start = world({ cardA: planted });
    const want: Record<(typeof FIELDS)[number], [unknown, string]> = {
      name: ['  Kestrel   Freight Holdings  ', 'Kestrel Freight Holdings'],
      country: [' zm ', 'ZM'],
      registration_number: ['  2020/654321/07 ', '2020/654321/07'],
      address: ['  1 Quay Street, Cape Town  ', '1 Quay Street, Cape Town'],
      size: ['LARGE', 'LARGE'],
    };
    const before = cardOf(start, A)!;
    for (const f of FIELDS) {
      const r = save({ version: 2, [f]: want[f][0] }, {}, { world: start });
      expect(r.status, `${f} alone (${say(r)})`).toBe(200);
      expect.soft(r.body?.details?.[f], `${f}: the answer holds the cleaned value`).toBe(want[f][1]);
      expect.soft(r.body?.version, `${f}: version + 1`).toBe(3);
      const c = cardOf(after(r), A)!;
      expect.soft(c[f], `${f}: the card holds the cleaned value`).toBe(want[f][1]);
      expect.soft(c['details_version'], `${f}: the card's version is 3`).toBe('3');
      expect.soft(cardWithout(c, f, 'details_version'), `${f}: every other attribute is byte-equal`).toEqual(cardWithout(before, f, 'details_version'));
      expect.soft(same(cardRow(after(r), B), cardRow(start, B)), `${f}: B's card untouched`).toBe(true);
      expect.soft(updatePaths(r), `${f}: the card update names only that field and details_version`).toEqual([f, 'details_version'].sort());
    }
    const all = save({ version: 2, ...Object.fromEntries(FIELDS.map((f) => [f, want[f][0]])) }, {}, { world: start });
    expect(all.status, `all five at once (${say(all)})`).toBe(200);
    expect.soft(all.body?.details, 'all five cleaned').toEqual(Object.fromEntries(FIELDS.map((f) => [f, want[f][1]])));
    expect.soft(all.body?.version, 'version + 1 once').toBe(3);
    expect.soft(cardWithout(cardOf(after(all), A), ...FIELDS, 'details_version'), 'all five: every other attribute byte-equal').toEqual(cardWithout(before, ...FIELDS, 'details_version'));
    expect.soft(updatePaths(all), 'all five: the card update names only the five and details_version').toEqual([...FIELDS, 'details_version'].sort());
    expect.soft(all.body, 'the save answers exactly what a read answers next (the GET shape, its history holding the new line)').toEqual(read({}, { world: after(all) }).body);
    // Clearing the three optional fields removes them from the card.
    const cleared = save({ version: 2, registration_number: null, address: '', size: null }, {}, { world: start });
    expect(cleared.status, `clearing (${say(cleared)})`).toBe(200);
    const c2 = cardOf(after(cleared), A)!;
    expect.soft(['registration_number', 'address', 'size'].filter((k) => k in c2), 'the three are removed from the card').toEqual([]);
    expect.soft(updatePaths(cleared), 'clearing: the update names only the three and details_version').toEqual(['address', 'details_version', 'registration_number', 'size']);
    expect.soft(cleared.body?.details, 'and answer null').toEqual({ name: NAME.A, country: 'ZA', registration_number: null, address: null, size: null });
    expect.soft(cardWithout(c2, 'registration_number', 'address', 'size', 'details_version'), 'clearing: everything else byte-equal').toEqual(cardWithout(before, 'registration_number', 'address', 'size', 'details_version'));
  });

  test('AC-A3 One transaction holds the card update and exactly one HISTORY#<iso>#<ulid> line (DETAILS, tenant_id, by, at, changes from/to); a refused transaction writes neither and answers 500; the line holds no name or email', () => {
    once(); T();
    const start = world({ cardA: fullA() });
    const r = save({ version: 2, name: 'Kestrel Freight Holdings', address: null, size: 'SMALL' }, {}, { world: start });
    expect(r.status, say(r)).toBe(200);
    expect(writes(r).map((c) => c.op), 'one write call, a transaction').toEqual(['TransactWriteItems']);
    const items: any[] = writes(r)[0]!.input.TransactItems;
    expect(items.map((i) => Object.keys(i)[0]).sort(), 'an Update and a Put').toEqual(['Put', 'Update']);
    const upd = items.find((i) => i.Update).Update;
    const put = items.find((i) => i.Put).Put;
    expect.soft([upd.TableName, upd.Key], 'the Update is A\'s card').toEqual([TENANTS, { pk: s(`TENANT#${A}`), sk: s('PROFILE') }]);
    expect.soft(put.TableName, 'the Put is on the company list').toBe(TENANTS);
    expect.soft(String(put.ConditionExpression ?? ''), 'the line is written only if it does not exist').toMatch(/attribute_not_exists/);
    const before = historyOf(start, A);
    const lines = historyOf(after(r), A).filter((x) => !before.some((y) => y['sk'] === x['sk']));
    expect(lines, 'exactly one new history line').toHaveLength(1);
    const line = lines[0]!;
    expect.soft(String(line['sk']), 'HISTORY#<iso time>#<ulid>').toMatch(LINE_SK);
    expect.soft(Object.keys(line).sort(), 'exactly these attributes').toEqual(['at', 'by', 'changes', 'kind', 'pk', 'sk', 'tenant_id']);
    expect.soft([line['pk'], line['tenant_id'], line['kind'], line['by'], line['at']], 'company, kind, who (the sub) and when').toEqual([`TENANT#${A}`, A, 'DETAILS', SUB.adminA, NOW]);
    const rr = rows(after(r)).find((x) => x['sk'] === line['sk'])!;
    expect.soft(changesOf(rr), 'only the changed fields, from and to exactly (a cleared field goes to null)').toEqual([
      { field: 'name', from: NAME.A, to: 'Kestrel Freight Holdings' },
      { field: 'address', from: '12 Harbour Road, Durban', to: null },
    ]);
    const text = JSON.stringify(line);
    for (const x of [MAIL.adminA, PERSON.adminA, 'Lindiwe', 'Dlamini', '@']) expect.soft(text, `the line holds no "${x}"`).not.toContain(x);
    // All or nothing: the fake refuses the transaction; neither the card nor a line is written, and the answer is 500 without the error's words.
    const failed = save({ version: 2, name: 'Kestrel Freight Holdings' }, {}, { world: start, fail: { service: 'dynamodb', ops: ['TransactWriteItems'], name: 'InternalServerError', message: 'nh391-secret-words' } });
    expect.soft([failed.status, failed.body], 'a refused transaction answers 500').toEqual([500, { error: 'Something went wrong' }]);
    expect.soft(same(failed.tables, start.tables), 'nothing was written').toBe(true);
    expect.soft(everything(failed), 'the error\'s words reach no answer or log').not.toContain('nh391-secret-words');
  });

  test('AC-A4 Version and repeats: a stale version with a change is 409 CHANGED with the latest and writes nothing; the same body twice writes once; a body equal to the card writes nothing whatever its version; a card with no version takes 0 then has 1', () => {
    once(); T();
    const start = world({ cardA: fullA() });
    const latest = read({}, { world: start });
    const stale = save({ version: 1, address: '9 New Road, Durban' }, {}, { world: start });
    expect(stale.status, say(stale)).toBe(409);
    expect.soft(Object.keys(stale.body ?? {}).sort(), 'error and latest').toEqual(['error', 'latest']);
    expect.soft(stale.body?.error, 'CHANGED').toBe('CHANGED');
    expect.soft(stale.body?.latest, 'latest is the GET answer').toEqual(latest.body);
    expect.soft(writes(stale).length, 'nothing written').toBe(0);
    // Sent twice: the second answers 200 with the same values, writes nothing, adds no line.
    const first = save({ version: 2, address: '9 New Road, Durban' }, {}, { world: start });
    expect(first.status, say(first)).toBe(200);
    const second = save({ version: 2, address: '9 New Road, Durban' }, {}, { world: after(first) });
    expect.soft(second.status, `the repeat (${say(second)})`).toBe(200);
    expect.soft([second.body?.details?.address, second.body?.version], 'the repeat answers the saved value and version').toEqual(['9 New Road, Durban', 3]);
    expect.soft(writes(second).length, 'the repeat writes nothing').toBe(0);
    expect.soft(historyOf(after(second), A).length, 'one line from the two sends').toBe(historyOf(start, A).length + 1);
    // Equal to the card, whatever the version (even a stale or a future one): 200 and nothing written.
    for (const v of [0, 2, 7]) {
      const eq = save({ version: v, name: `  ${NAME.A} `, country: 'za', size: 'SMALL' }, {}, { world: start });
      expect.soft([eq.status, writes(eq).length], `a body equal to the card with version ${v}: 200 and no write`).toEqual([200, 0]);
    }
    // A card with no details_version: version 0 saves and leaves version 1; version 1 against it is stale.
    const fresh = save({ version: 0, size: 'MICRO' }, {}, { world: world() });
    expect.soft([fresh.status, fresh.body?.version, cardOf(after(fresh), A)?.['details_version']], 'version 0 on a card with none').toEqual([200, 1, '1']);
    const wrong = save({ version: 1, size: 'MICRO' }, {}, { world: world() });
    expect.soft([wrong.status, wrong.body?.error, writes(wrong).length], 'version 1 on a card with none is stale').toEqual([409, 'CHANGED', 0]);
    // Another save lands between this caller's read and its write: the condition holds, nothing of this save is written, 409 with the other save's values.
    const other = save({ version: 2, address: 'Other person\'s address' }, { who: 'adminA2' }, { world: start });
    expect(other.status, say(other)).toBe(200);
    const raced = save({ version: 2, size: 'LARGE' }, {}, { world: start, extra: { landBeforeTransact: { tables: { [TENANTS]: after(other).tables[TENANTS] } } } });
    expect.soft(raced.status, `a save that lost the race (${say(raced)})`).toBe(409);
    expect.soft(raced.body?.latest?.details?.address, 'answers the winner\'s values').toBe('Other person\'s address');
    expect.soft(same(raced.tables[TENANTS], after(other).tables[TENANTS]), 'and wrote nothing of its own').toBe(true);
  });

  test('AC-A5 Field checks: each rule refuses with 400 and the words under the right field (several at once), with no read or write; the edges pass; any field may be left out; null, \'\' and spaces clear the optional ones; a body with only version is 400 Unknown field', () => {
    once(); T(5);
    const start = world({ cardA: fullA() });
    const ctl = 'Kestrel\u0007Freight';
    const bad: Array<[string, Record<string, unknown>, Record<string, string>]> = [
      ['empty name', { name: '' }, { name: 'Enter the company name.' }],
      ['null name', { name: null }, { name: 'Enter the company name.' }],
      ['a name of only spaces', { name: '    ' }, { name: 'Enter the company name.' }],
      ['a 101-character name', { name: 'K'.repeat(101) }, { name: 'Use 100 characters or fewer' }],
      ['a digits-only name', { name: '1234567' }, { name: 'Check the company name' }],
      ['a name with a control character', { name: ctl }, { name: 'Check the company name' }],
      ['a name with a line break', { name: 'Kestrel\nFreight' }, { name: 'Check the company name' }],
      ['a null country', { country: null }, { country: 'Choose a country' }],
      ['an empty country', { country: '' }, { country: 'Choose a country' }],
      ['a country of spaces', { country: '   ' }, { country: 'Choose a country' }],
      ['a country outside the list', { country: 'NA' }, { country: 'Choose a country' }],
      ['a country name', { country: 'South Africa' }, { country: 'Choose a country' }],
      ['a 41-character registration number', { registration_number: '9'.repeat(41) }, { registration_number: 'Use 40 characters or fewer' }],
      ['a registration number with a line break', { registration_number: '2019/12\n3456/07' }, { registration_number: 'Check the registration number' }],
      ['a 201-character address', { address: 'a'.repeat(201) }, { address: 'Use 200 characters or fewer' }],
      ['an address with a line break', { address: '12 Harbour Road\nDurban' }, { address: 'Check the address' }],
      ['an address with a tab', { address: '12 Harbour Road\tDurban' }, { address: 'Check the address' }],
      ['a size outside the four', { size: 'HUGE' }, { size: 'Choose a range.' }],
      ['a size in lower case', { size: 'small' }, { size: 'Choose a range.' }],
      ['a size with spaces around it', { size: ' SMALL ' }, { size: 'Choose a range.' }],
      ['several at once', { name: '', country: 'XX', registration_number: '9'.repeat(41), address: 'a\nb', size: 'HUGE' },
        { name: 'Enter the company name.', country: 'Choose a country', registration_number: 'Use 40 characters or fewer', address: 'Check the address', size: 'Choose a range.' }],
      ['one bad, one good', { name: 'Kestrel Freight Holdings', size: 'HUGE' }, { size: 'Choose a range.' }],
    ];
    for (const [what, body, problems] of bad) {
      const r = save({ version: 2, ...body }, {}, { world: start });
      expect.soft([r.status, r.body], `${what}: 400 with the words under the field (${say(r)})`).toEqual([400, { problems }]);
      expect.soft(NO_CALL(r), `${what}: no read and no write`).toEqual([]);
    }
    // The edges pass.
    const edges: Array<[string, Record<string, unknown>, Record<string, unknown>]> = [
      ['a 100-character name', { name: 'K'.repeat(100) }, { name: 'K'.repeat(100) }],
      ['a name with digits and letters', { name: '1st Freight 2026' }, { name: '1st Freight 2026' }],
      ['a 40-character registration number', { registration_number: '9'.repeat(40) }, { registration_number: '9'.repeat(40) }],
      ['a 200-character address', { address: 'a'.repeat(200) }, { address: 'a'.repeat(200) }],
      ['a 100-character name with spaces around it', { name: `  ${'K'.repeat(100)} ` }, { name: 'K'.repeat(100) }],
      ['a 40-character registration number with spaces around it', { registration_number: `  ${'9'.repeat(40)} ` }, { registration_number: '9'.repeat(40) }],
      ['a 200-character address with spaces around it', { address: `  ${'a'.repeat(200)} ` }, { address: 'a'.repeat(200) }],
      ['lower-case za is stored as ZA', { country: 'za', size: 'MEDIUM' }, { country: 'ZA', size: 'MEDIUM' }],
      ['ZW', { country: 'ZW' }, { country: 'ZW' }],
    ];
    for (const [what, body, want] of edges) {
      const r = save({ version: 2, ...body }, {}, { world: start });
      expect.soft(r.status, `${what} passes (${say(r)})`).toBe(200);
      for (const [k, v] of Object.entries(want)) {
        expect.soft(r.body?.details?.[k], `${what}: answer ${k}`).toBe(v);
        expect.soft(cardOf(after(r), A)?.[k], `${what}: stored ${k}`).toBe(v);
      }
    }
    // Any field may be left out: version and address only keeps the name and country as they were.
    const only = save({ version: 2, address: '3 Pier Lane, Durban' }, {}, { world: start });
    expect.soft(only.status, `version and address only (${say(only)})`).toBe(200);
    expect.soft([cardOf(after(only), A)?.['name'], cardOf(after(only), A)?.['country'], cardOf(after(only), A)?.['address']], 'name and country unchanged, address saved').toEqual([NAME.A, 'ZA', '3 Pier Lane, Durban']);
    // null, '' and only spaces clear the registration number and the address; null and '' clear the size.
    for (const v of [null, '', '   ']) {
      for (const f of ['registration_number', 'address'] as const) {
        const r = save({ version: 2, [f]: v }, {}, { world: start });
        expect.soft([r.status, r.body?.details?.[f], f in (cardOf(after(r), A) ?? {})], `${f} ${JSON.stringify(v)} clears it`).toEqual([200, null, false]);
      }
    }
    for (const v of [null, '']) {
      const r = save({ version: 2, size: v }, {}, { world: start });
      expect.soft([r.status, r.body?.details?.size, 'size' in (cardOf(after(r), A) ?? {})], `size ${JSON.stringify(v)} clears it`).toEqual([200, null, false]);
    }
    // A body with version and none of the five fields (spec check N-1).
    const none = save({ version: 2 }, {}, { world: start });
    expect.soft([none.status, none.body], 'only version: 400 Unknown field').toEqual([400, { error: 'Unknown field' }]);
    expect.soft(NO_CALL(none), 'only version: no read and no write').toEqual([]);
  });

  test('AC-A6 Refused fields and shapes: other keys are NOT_ALLOWED (sorted); a non-string value is BAD_VALUE with the first such field; a body that is not an object, or a bad version, is BAD_VALUE; no AWS call in any', () => {
    once(); T(4);
    const keys = ['tenant_id', 'tenantId', 'company', 'status', 'how', 'founding', 'created_by', 'nickname'];
    for (const k of keys) {
      const r = save({ version: 0, [k]: A, address: 'x' });
      expect.soft([r.status, r.body], `${k}: NOT_ALLOWED naming it (${say(r)})`).toEqual([400, { error: 'NOT_ALLOWED', fields: [k] }]);
      expect.soft(NO_CALL(r), `${k}: no AWS call`).toEqual([]);
    }
    const many = save({ version: 0, status: 'PAUSED', tenant_id: B, nickname: 'x', name: 'Fine Name' });
    expect.soft([many.status, many.body], 'several: every such key, sorted').toEqual([400, { error: 'NOT_ALLOWED', fields: ['nickname', 'status', 'tenant_id'] }]);
    const first = save({ status: 'PAUSED' });
    expect.soft([first.status, first.body], 'a refused key is named even before the version is checked').toEqual([400, { error: 'NOT_ALLOWED', fields: ['status'] }]);
    for (const f of FIELDS) {
      for (const [what, v] of [['a number', 7], ['a boolean', true], ['an object', { x: 'y' }], ['a list', ['a']]] as const) {
        const r = save({ version: 0, [f]: v });
        expect.soft([r.status, r.body], `${f} as ${what}: BAD_VALUE`).toEqual([400, { error: 'BAD_VALUE', field: f }]);
        expect.soft(NO_CALL(r), `${f} as ${what}: no AWS call`).toEqual([]);
      }
    }
    const two = save({ version: 0, size: 3, address: ['x'], country: false });
    expect.soft(two.body, 'two wrong fields: the first in the order name, country, registration_number, address, size').toEqual({ error: 'BAD_VALUE', field: 'country' });
    const two2 = save({ version: 0, size: 3, registration_number: 5, name: 'Fine Name' });
    expect.soft(two2.body, 'a good name and two wrong: registration_number first').toEqual({ error: 'BAD_VALUE', field: 'registration_number' });
    const typeBeatsWords = save({ version: 0, name: '', size: 9 });
    expect.soft([typeBeatsWords.status, typeBeatsWords.body], 'a wrong type is answered before any field words').toEqual([400, { error: 'BAD_VALUE', field: 'size' }]);
    for (const [what, raw] of [['a list', '[]'], ['a string', '"text"'], ['null', 'null'], ['a number', '42'], ['broken JSON', '{"version":']] as const) {
      const r = save(undefined, { rawBody: raw });
      expect.soft([r.status, r.body], `a body that is ${what}: BAD_VALUE, field null`).toEqual([400, { error: 'BAD_VALUE', field: null }]);
      expect.soft(NO_CALL(r), `a body that is ${what}: no AWS call`).toEqual([]);
    }
    for (const [what, body] of [['missing', { address: 'x' }], ['negative', { version: -1, address: 'x' }], ['fractional', { version: 1.5, address: 'x' }], ['text', { version: '1', address: 'x' }], ['null', { version: null, address: 'x' }]] as const) {
      const r = save(body);
      expect.soft([r.status, r.body], `version ${what}: BAD_VALUE version`).toEqual([400, { error: 'BAD_VALUE', field: 'version' }]);
      expect.soft(NO_CALL(r), `version ${what}: no AWS call`).toEqual([]);
    }
  });

  test('AC-A7 Roles: only admin (and the two old admin groups) on an ID token pass, on both routes; every other role, tick, old group and an access token get 403 with no AWS call; no company on the sign-in is 403', () => {
    once(); T(4);
    const refused: Array<[string, Record<string, unknown>]> = [
      ['hr_staff', { 'cognito:groups': '[hr_staff]' }], ['manager', { 'cognito:groups': '[manager]' }], ['employee', { 'cognito:groups': '[employee]' }],
      ['guest', { 'cognito:groups': '[guest]' }], ['perm-recruitment', { 'cognito:groups': '[perm-recruitment]' }], ['perm-it', { 'cognito:groups': '[perm-it]' }],
      ['perm-approve-offers', { 'cognito:groups': '[perm-approve-offers]' }], ['HR with every tick', { 'cognito:groups': '[hr_staff perm-recruitment perm-it perm-approve-offers]' }],
      ['naleko-it-provisioning', { 'cognito:groups': '[naleko-it-provisioning]' }], ['ITAdmin', { 'cognito:groups': '[ITAdmin]' }],
      ['naleko-onboarding-hr', { 'cognito:groups': '[naleko-onboarding-hr]' }], ['naleko-talentflow-hr', { 'cognito:groups': '[naleko-talentflow-hr]' }],
      ['no group', { 'cognito:groups': '[]' }], ['an access token with admin', { 'cognito:groups': '[admin]', token_use: 'access' }],
      ['admin as a word inside another group', { 'cognito:groups': '[administrators]' }],
    ];
    for (const [what, over] of refused) {
      for (const method of ['GET', 'PATCH'] as const) {
        const r = method === 'GET' ? read({ claims: claims('adminA', over) }) : save({ version: 0, address: 'x' }, { claims: claims('adminA', over) });
        expect.soft([r.status, r.body], `${what} ${method}: 403 (${say(r)})`).toEqual([403, { error: 'Forbidden' }]);
        expect.soft(NO_CALL(r), `${what} ${method}: no AWS call`).toEqual([]);
        expect.soft(writes(r).length, `${what} ${method}: nothing written`).toBe(0);
      }
    }
    for (const g of ['[admin]', '[naleko-talentflow-admin]', '[TalentFlowAdmin]', '[admin hr_staff]']) {
      const r = read({ claims: claims('adminA', { 'cognito:groups': g }) });
      expect.soft(r.status, `${g} may read (${say(r)})`).toBe(200);
      const w = save({ version: 0, size: 'MICRO' }, { claims: claims('adminA', { 'cognito:groups': g }) });
      expect.soft(w.status, `${g} may save (${say(w)})`).toBe(200);
    }
    for (const method of ['GET', 'PATCH'] as const) {
      const r = method === 'GET' ? read({ who: 'none' }) : save({ version: 0, address: 'x' }, { who: 'none' });
      expect.soft([r.status, NO_CALL(r)], `an Administrator with no company on the sign-in, ${method}: 403, no AWS call`).toEqual([403, []]);
      const bad = method === 'GET' ? read({ claims: claims('adminA', { tenant_id: 'not-a-company' }) }) : save({ version: 0, address: 'x' }, { claims: claims('adminA', { tenant_id: 'not-a-company' }) });
      expect.soft([bad.status, NO_CALL(bad)], `a company claim that is not a company id, ${method}: 403, no AWS call`).toEqual([403, []]);
    }
  });

  test('AC-A8 Company B walk: B reads and saves only B; A named in the query, body, path or a header changes nothing; A\'s card and history stay byte-equal; no card is 404; a card stamped with another company is 404; a save never creates a card', () => {
    once(); T(4);
    const marked = details(A, '2026-12-01T08:00:00.000Z', SUB.adminA, [{ field: 'address', from: null, to: '77 Secret Lane, Kestrel' }]);
    const start = world({ cardA: fullA({ address: s('77 Secret Lane, Kestrel') }), rows: [marked] });
    const aParts = [NAME.A, '77 Secret Lane, Kestrel', '2019/123456/07', A, 'Kestrel'];
    const notA = (r: Run, what: string) => {
      const text = everything(r);
      for (const x of aParts) expect.soft(text, `${what}: "${x}" is in no part of B's answer or logs`).not.toContain(x);
    };
    const plainB = read({ who: 'adminB' }, { world: start });
    expect(plainB.status, say(plainB)).toBe(200);
    expect.soft(plainB.body?.details, 'B reads B').toEqual({ name: NAME.B, country: 'ZA', registration_number: null, address: null, size: null });
    expect.soft((plainB.body?.history ?? []).map((h: any) => h.kind), 'B\'s history only (its CREATED line)').toEqual(['CREATED']);
    notA(plainB, 'B\'s read');
    const sneaky = { query: { tenant_id: A, tenantId: A, company: A }, headers: { 'x-tenant-id': A, 'x-company-id': A }, path: { tenantId: A, id: A } };
    const readSneaky = read({ who: 'adminB', ...sneaky }, { world: start });
    expect.soft(readSneaky.body, 'A in the query, path and headers: B still reads exactly B').toEqual(plainB.body);
    notA(readSneaky, 'B\'s read naming A');
    expect.soft(readSneaky.calls.filter((c) => c.service === 'dynamodb').every((c) => !JSON.stringify(c.input).includes(A)), 'no call of B\'s read names A').toBe(true);
    const saveSneaky = save({ version: 0, address: '5 Umoya Road' }, { who: 'adminB', ...sneaky }, { world: start });
    expect.soft(saveSneaky.status, `B saves B with A in the query, path and headers (${say(saveSneaky)})`).toBe(200);
    expect.soft(cardOf(after(saveSneaky), B)?.['address'], 'B\'s card holds B\'s save').toBe('5 Umoya Road');
    expect.soft(same(cardRow(after(saveSneaky), A), cardRow(start, A)), 'A\'s card is byte-equal').toBe(true);
    expect.soft(same(historyOf(after(saveSneaky), A), historyOf(start, A)), 'A\'s history is byte-equal').toBe(true);
    expect.soft(historyOf(after(saveSneaky), B).filter((x) => x['kind'] === 'DETAILS').map((x) => x['tenant_id']), 'B\'s new line is B\'s').toEqual([B]);
    expect.soft(writes(saveSneaky).every((c) => !JSON.stringify(c.input).includes(A)), 'no write of B\'s names A').toBe(true);
    notA(saveSneaky, 'B\'s save naming A');
    const withBody = save({ version: 0, address: 'x', tenant_id: A }, { who: 'adminB' }, { world: start });
    expect.soft([withBody.status, withBody.body?.error, NO_CALL(withBody)], 'A in the body: refused, no AWS call').toEqual([400, 'NOT_ALLOWED', []]);
    // No card: 404 on both, nothing written.
    const noCard = world();
    noCard.tables[TENANTS] = noCard.tables[TENANTS]!.filter((x) => !(x['pk']?.S === `TENANT#${B}` && x['sk']?.S === 'PROFILE'));
    for (const method of ['GET', 'PATCH'] as const) {
      const r = method === 'GET' ? read({ who: 'adminB' }, { world: noCard }) : save({ version: 0, address: 'x' }, { who: 'adminB' }, { world: noCard });
      expect.soft([r.status, r.body], `no card, ${method}: 404`).toEqual([404, { error: 'Not found' }]);
      expect.soft(writes(r).length, `no card, ${method}: nothing written`).toBe(0);
      expect.soft(cardRow(after(r), B), `no card, ${method}: no card made`).toBeUndefined();
    }
    // A card under B's key stamped with A's company: 404, nothing written (and A's values never answered).
    const stamped = world({ cardB: card(B, 'Stamped Wrong Co', { tenant_id: s(A) }) });
    for (const method of ['GET', 'PATCH'] as const) {
      const r = method === 'GET' ? read({ who: 'adminB' }, { world: stamped }) : save({ version: 0, address: 'x' }, { who: 'adminB' }, { world: stamped });
      expect.soft([r.status, r.body], `a card stamped with another company, ${method}: 404`).toEqual([404, { error: 'Not found' }]);
      expect.soft(same(r.tables, stamped.tables), `stamped, ${method}: nothing written`).toBe(true);
      expect.soft(r.raw, `stamped, ${method}: its name is not answered`).not.toContain('Stamped Wrong Co');
    }
    // The card is deleted between the read and the write: the save does not succeed and makes no card and no line.
    const gone = world();
    const without = gone.tables[TENANTS]!.filter((x) => !(x['pk']?.S === `TENANT#${B}` && x['sk']?.S === 'PROFILE'));
    const raced = save({ version: 0, address: '5 Umoya Road' }, { who: 'adminB' }, { world: gone, extra: { landBeforeTransact: { tables: { [TENANTS]: without } } } });
    expect.soft(raced.status, `a card deleted between read and write (${say(raced)})`).not.toBe(200);
    expect.soft(cardRow(after(raced), B), 'no card is made').toBeUndefined();
    expect.soft(historyOf(after(raced), B).filter((x) => x['kind'] === 'DETAILS'), 'no line is written').toEqual([]);
  });

  test('AC-A9 History answer: newest first, at most 50, CREATED and DETAILS only; DETAILS answers who from the pool (null for another company or no name); CREATED answers kind, at and how only; no sub, id, email or key anywhere', () => {
    once(); T(4);
    const ch = (to: string) => [{ field: 'address', from: null, to }];
    const planted: Row[] = [
      details(A, '2026-11-02T08:00:00.000Z', SUB.adminA2, ch('Line by Sipho'), '01JF3333333333333333333331'),
      details(A, '2026-11-05T08:00:00.000Z', SUB.adminB, ch('Line by B person'), '01JF3333333333333333333332'),
      details(A, '2026-11-03T08:00:00.000Z', SUB.nameless, ch('Line by nameless'), '01JF3333333333333333333333'),
      { pk: s(`TENANT#${A}`), sk: s('HISTORY#2026-11-04T08:00:00.000Z#01JF3333333333333333333334'), tenant_id: s(A), kind: s('PAUSED'), by: s(SUB.adminA), at: s('2026-11-04T08:00:00.000Z') },
    ];
    const r = read({}, { world: world({ rows: planted }) });
    expect(r.status, say(r)).toBe(200);
    const h = r.body.history as any[];
    expect(h.map((x) => `${x.kind} ${x.at}`), 'newest first, CREATED and DETAILS only (no PAUSED, no MODULES# row)').toEqual([
      'DETAILS 2026-11-05T08:00:00.000Z', 'DETAILS 2026-11-03T08:00:00.000Z', 'DETAILS 2026-11-02T08:00:00.000Z', 'CREATED 2026-10-01T08:00:00.000Z',
    ]);
    expect.soft(h.slice(0, 3).map((x) => x.who), 'who: null for another company\'s sub and for no name; the pool name for a same-company sub').toEqual([null, null, PERSON.adminA2]);
    for (const x of h.slice(0, 3)) expect.soft(Object.keys(x).sort(), 'a DETAILS line answers exactly kind, at, who, changes').toEqual(['at', 'changes', 'kind', 'who']);
    expect.soft(h[2]?.changes, 'changes as stored').toEqual([{ field: 'address', from: null, to: 'Line by Sipho' }]);
    expect.soft(h[3], 'CREATED: kind, at, how only').toEqual({ kind: 'CREATED', at: '2026-10-01T08:00:00.000Z', how: 'naleko-script' });
    for (const x of [OPERATOR, 'nh391-operator', ...Object.values(SUB), ...Object.values(MAIL), `TENANT#`, 'HISTORY#', 'admin_sub', A, '01JF']) expect.soft(r.raw, `no "${x}" in the answer`).not.toContain(x);
    // At most 50: 60 lines answer the newest 50.
    const sixty: Row[] = Array.from({ length: 60 }, (_x, i) => details(A, `2026-11-${String(1 + Math.floor(i / 3)).padStart(2, '0')}T0${i % 3}:00:00.000Z`, SUB.adminA2, ch(`n${i}`), `01JF4${String(i).padStart(21, '0')}`));
    const many = read({}, { world: world({ rows: sixty }) });
    expect(many.status, say(many)).toBe(200);
    const mh = many.body.history as any[];
    expect.soft(mh.length, 'at most 50 lines').toBe(50);
    expect.soft(mh.map((x) => x.changes?.[0]?.to), 'the newest 50, newest first').toEqual(Array.from({ length: 50 }, (_x, i) => `n${59 - i}`));
  });

  test('AC-A10 The name reaches people: after a rename by the route, GET /v1/company answers it on the next call; the start page, the notice, the invite email, the set-password lookup and companyName() carry it in a fresh function; the interview email carries it at once; B\'s name is unchanged in all', async () => {
    once(); T(6);
    const NEW = 'Kestrel Renamed Logistics';
    // GET /v1/company (NH-388 step A).
    const w1 = world();
    const ren1 = save({ version: 0, name: NEW }, {}, { world: w1 });
    expect(ren1.status, say(ren1)).toBe(200);
    const g = companyCall({ route: 'company', who: 'hrA' }, { rows: after(ren1).tables[TENANTS] });
    expect.soft([g.status, g.body?.name], 'GET /v1/company answers the new name on the next call').toEqual([200, NEW]);
    const gB = companyCall({ route: 'company', who: 'hrB' }, { rows: after(ren1).tables[TENANTS] });
    expect.soft(gB.body?.name, 'B still answers B').toBe(NAME.B);
    // The onboarding readers (NH-388 step B), each a fresh function (so a cold cache).
    const t2 = b388World();
    const ren2 = runFile(HANDLER, eventFor('PATCH', { version: 0, name: NEW }), { world: { tables: t2, cognito: { users: [] } } });
    expect(ren2.status, say(ren2)).toBe(200);
    const t3 = ren2.tables;
    const start = b388Run('getMyStart', { who: 'empA' }, { tables: t3 });
    expect.soft([start.status, start.body?.company], 'A\'s start page').toEqual([200, NEW]);
    expect.soft(JSON.stringify(start.body?.notice), 'the notice names the new name').toContain(NEW);
    expect.soft(JSON.stringify(start.body?.notice), 'and not the old').not.toContain('Kestrel Freight (Pty) Ltd');
    const look = b388Run('lookupInvite', { who: 'public', method: 'POST', body: { token: b388TokenOf('a1') } }, { tables: t3 });
    expect.soft([look.status, look.body?.company], 'A\'s set-password lookup').toEqual([200, NEW]);
    const resend = b388Run('resendInvite', { who: 'hrA', method: 'POST', path: { id: EMP.a1 } }, { tables: t3 });
    expect.soft(resend.status, 'A\'s invite resent').toBe(200);
    expect.soft(String(resend.mail[0]?.Subject ?? ''), 'the invite email subject').toContain(NEW);
    expect.soft(String(resend.mail[0]?.TextBody ?? ''), 'the invite email text').toContain(NEW);
    expect.soft(b388Reader(A, { tables: t3 }).name, 'companyName() in a fresh function').toBe(NEW);
    const startB = b388Run('getMyStart', { who: 'empB' }, { tables: t3 });
    const lookB = b388Run('lookupInvite', { who: 'public', method: 'POST', body: { token: b388TokenOf('b1') } }, { tables: t3 });
    expect.soft([startB.body?.company, lookB.body?.company, b388Reader(B, { tables: t3 }).name], 'B\'s start page, lookup and companyName() keep B\'s name').toEqual([NAME.B, NAME.B, NAME.B]);
    for (const r of [startB, lookB]) expect.soft(r.all, 'B never sees the new name').not.toContain(NEW);
    // The interview email reads the card directly: at once.
    const t4 = withPanel(int04World(), { candidate_interview_emails: 'ON' });
    const ren4 = runFile(HANDLER, eventFor('PATCH', { version: 0, name: NEW }), { world: { tables: t4, cognito: { users: [] } } });
    expect(ren4.status, say(ren4)).toBe(200);
    const booked = book(W.recruiter, K4.book, { type: 'TECHNICAL', at: '2026-12-03T07:30:00.000Z', length_minutes: 75, where: 'IN_PERSON', place: SECRET.place, panel: [P.p1, P.p2] }, ren4.tables);
    expect(booked.response?.statusCode, `the booking (${String(booked.response?.body ?? '').slice(0, 200)})`).toBe(201);
    const cand = emailsOf(booked).find((m: any) => m.recipientEmail === CAND.email);
    expect.soft(String(cand?.text ?? ''), 'the candidate\'s interview email names the new name at once').toContain(NEW);
    expect.soft(emailsOf(booked).map((m: any) => `${m.subject} ${m.text}`).join('\n'), 'no interview email holds the old name').not.toContain(COMPANY_A);
  });

  test('AC-A11 Consent kept: an employee who accepted before a rename still answers consented, may still upload, and the stored consent row (with notice_sha256) is byte-equal; only shared/consent.mjs under lambda/ names notice_sha256', async () => {
    once(); T(4);
    const NEW = 'Umoya Water Holdings';
    const notice = await import(pathToFileURL(join(REPO, 'lambda', 'shared', 'privacy-notice.mjs')).href) as { CURRENT_NOTICE_VERSION: string };
    const first = b388Run('getMyStart', { who: 'empB' });
    expect(first.status, say(first as unknown as Run)).toBe(200);
    const accepted = b388Run('recordConsent', { who: 'empB', method: 'POST', body: { version: notice.CURRENT_NOTICE_VERSION } });
    expect(accepted.status, 'the notice is accepted').toBe(201);
    const consentBefore = JSON.stringify(accepted.tables['employee_consents']);
    const ren = runFile(HANDLER, eventFor('PATCH', { version: 0, name: NEW }, 'adminB'), { world: { tables: accepted.tables, cognito: { users: [] } } });
    expect(ren.status, say(ren)).toBe(200);
    expect.soft(JSON.stringify(ren.tables['employee_consents']), 'the rename leaves the consent rows byte-equal').toBe(consentBefore);
    const later = b388Run('getMyStart', { who: 'empB' }, { tables: ren.tables });
    expect.soft([later.status, later.body?.company, later.body?.consent?.version], 'the start page shows the new name and still has consented').toEqual([200, NEW, notice.CURRENT_NOTICE_VERSION]);
    expect.soft(JSON.stringify(later.tables['employee_consents']), 'reading again leaves them byte-equal').toBe(consentBefore);
    const rowsAfter = b388RowsOf(later, 'employee_consents').filter((x) => x['employee_id'] === EMP.b1);
    expect.soft(rowsAfter.length, 'one consent row').toBe(1);
    const ev = httpEvent({ authorizer: b388Authorizer('empB'), body: { documentType: 'NATIONAL_ID', fileName: 'id.pdf', contentType: 'application/pdf', fileSize: 2048 } });
    ev.requestContext.http.method = 'POST';
    const up = b388RunFile(join(REPO, 'lambda', 'createMyUploadLink', 'index.mjs'), ev, { tables: ren.tables });
    expect.soft(up.status, `the upload link is still allowed (${up.raw.slice(0, 200)})`).toBe(200);
    // Nothing reads the fingerprint but the consent code (a grep, no file text or hash pinned).
    const hits: string[] = [];
    const walk = (d: string): void => { for (const n of readdirSync(d)) { if (n === 'node_modules') continue; const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.(m?js|cjs|ts)$/.test(n) && !/\.test\./.test(n) && readFileSync(p, 'utf8').includes('notice_sha256')) hits.push(relative(join(REPO, 'lambda'), p)); } };
    walk(join(REPO, 'lambda'));
    expect.soft(hits, 'only shared/consent.mjs names notice_sha256').toEqual(['shared/consent.mjs']);
    void STAFF;
  });

  test('AC-A12 Permissions exact: the role holds exactly the A9 lines (declared), kms.tf gains one dynamodb_read_role_arns line, two routes on the employees API with its Cognito authoriser, OpenAPI and walk rows, CORS unchanged; the two country lists are equal; manageCompany loads no package it does not ship', async () => {
    once(); T(6);
    // (a) The two country lists, as values (D-391.17).
    const own = await import(pathToFileURL(SHARED).href) as { DETAIL_COUNTRIES?: unknown };
    const made = runFile(join(__dirname, 'support', 'nh-391', 'countries-of-create-company.mjs'), {}, {});
    expect(Array.isArray(own.DETAIL_COUNTRIES), 'shared/company-details.mjs exports DETAIL_COUNTRIES').toBe(true);
    expect(made.body?.countries, `create-company.mjs COUNTRIES, read under the fakes (${made.error?.message?.slice(0, 300) ?? ''})`).toBeTruthy();
    expect(own.DETAIL_COUNTRIES, 'the two lists are equal').toEqual(made.body?.countries);
    // (b) Every import of manageCompany, followed through lambda/, with no fake loaded: only @aws-sdk/*, node:* and its own package.json.
    const pkg = JSON.parse(readFileSync(join(REPO, 'lambda', 'manageCompany', 'package.json'), 'utf8')) as { dependencies?: Record<string, string> };
    const deps = Object.keys(pkg.dependencies ?? {});
    const seen = new Set<string>();
    const bare = new Set<string>();
    const follow = (file: string): void => {
      if (seen.has(file)) return;
      seen.add(file);
      const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      const specs = [...src.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"]([^'"]+)['"]/g)].map((m) => m[1]!);
      for (const spec of specs) {
        if (spec.startsWith('.')) {
          let p = resolve(dirname(file), spec);
          if (!existsSync(p) && existsSync(`${p}.mjs`)) p = `${p}.mjs`;
          if (!existsSync(p) && existsSync(`${p}.js`)) p = `${p}.js`;
          expect.soft(existsSync(p), `${relative(REPO, file)} imports ${spec}, which exists`).toBe(true);
          expect.soft(p.startsWith(join(REPO, 'lambda') + '/'), `${relative(REPO, file)} imports only inside lambda/`).toBe(true);
          if (existsSync(p)) follow(p);
        } else bare.add(spec);
      }
    };
    follow(HANDLER);
    const notShipped = [...bare].filter((b) => !b.startsWith('node:') && !b.startsWith('@aws-sdk/') && !deps.includes(b.split('/').slice(0, b.startsWith('@') ? 2 : 1).join('/')));
    expect(notShipped, `packages manageCompany would load but does not ship (files read: ${[...seen].map((f) => relative(REPO, f)).join(', ')})`).toEqual([]);
    expect.soft([...seen].map((f) => relative(REPO, f)), 'it never loads create-company.mjs').not.toContain('lambda/shared/create-company.mjs');
    // The role, read the way the pins checker reads it.
    const iam = JSON.parse(execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'iam', '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
    const fnBlock = blocks(tfFiles(), 'resource').find((b) => b.labels[0] === 'aws_lambda_function' && /function_name\s*=\s*"manageCompany"/.test(b.body));
    expect(fnBlock, 'a function named manageCompany').toBeTruthy();
    const roleLabel = /role\s*=\s*aws_iam_role\.([\w-]+)\.arn/.exec(fnBlock!.body)?.[1] ?? '';
    expect(roleLabel, 'it has its own role').toBeTruthy();
    const roleBlock = blocks(tfFiles(), 'resource').find((b) => b.labels[0] === 'aws_iam_role' && b.labels[1] === roleLabel);
    expect.soft(/name\s*=\s*"naleko-manageCompany-role"/.test(roleBlock?.body ?? ''), 'the role is naleko-manageCompany-role').toBe(true);
    const fnUsers = blocks(tfFiles(), 'resource').filter((b) => b.labels[0] === 'aws_lambda_function' && new RegExp(`aws_iam_role\\.${roleLabel}\\.arn`).test(b.body));
    expect.soft(fnUsers.map((b) => b.labels[1]), 'no other function uses the role').toEqual([fnBlock!.labels[1]]);
    const policyOwners = Object.keys(iam.owners).filter((k) => /aws_iam_role_policy(_attachment)?\./.test(k) && (iam.owners[k].lines ?? []).some((l: string) => new RegExp(`role = aws_iam_role\\.${roleLabel}\\.(name|id)`).test(l)));
    expect(policyOwners.length, `one policy on the role (${policyOwners.join(', ')})`).toBe(1);
    const lines: string[] = (iam.owners[policyOwners[0]!].lines ?? []).filter((l: string) => /^Allow /.test(l)).sort();
    const TEN = 'aws_dynamodb_table.tenants.arn';
    const LG = '{"ForAllValues:StringLike":{"dynamodb:LeadingKeys":["TENANT#*"]}}';
    const LG2 = '{"ForAllValues:StringLike":{"dynamodb:LeadingKeys":["TENANT#*","USER#*"]}}';
    const LOG = 'arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/manageCompany:*';
    expect(lines, 'exactly the A9 lines').toEqual([
      'Allow cognito-idp:AdminGetUser aws_cognito_user_pool.naleko_dev.arn null',
      `Allow dynamodb:GetItem ${TEN} ${LG}`, `Allow dynamodb:PutItem ${TEN} ${LG}`, `Allow dynamodb:Query ${TEN} ${LG2}`, `Allow dynamodb:UpdateItem ${TEN} ${LG}`,
      `Allow logs:CreateLogGroup ${LOG} null`, `Allow logs:CreateLogStream ${LOG} null`, `Allow logs:PutLogEvents ${LOG} null`,
      'Allow xray:PutTelemetryRecords * null', 'Allow xray:PutTraceSegments * null',
    ].sort());
    expect.soft(Object.keys(iam.owners).filter((k) => k !== policyOwners[0] && (iam.owners[k].lines ?? []).some((l: string) => new RegExp(`aws_iam_role\\.${roleLabel}\\.(name|id)`).test(l)) && /policy|attachment/.test(k)), 'no other policy or attachment on the role').toEqual([]);
    // The key: one line on dynamodb_read_role_arns, none on allowed_role_arns.
    const kms = Object.entries(iam.owners).find(([k]) => /module\.kms_pii$/.test(k))?.[1] as { lines?: string[] } | undefined;
    const listOf = (name: string) => (kms?.lines ?? []).find((l) => l.startsWith(`${name} = [`)) ?? '';
    const roleArn = `aws_iam_role.${roleLabel}.arn`;
    expect.soft(listOf('dynamodb_read_role_arns').split(',').filter((x) => x.replace(/[[\]\s]/g, '').endsWith(roleArn)).length, 'once on the key\'s read list').toBe(1);
    expect.soft(listOf('allowed_role_arns').includes(roleArn), 'not on the key\'s encrypt list').toBe(false);
    // Routes: exactly two, on the employees API with its Cognito authoriser, to this function's integration.
    const integ = blocks(tfFiles(), 'resource').filter((b) => b.labels[0] === 'aws_apigatewayv2_integration' && b.body.includes(`aws_lambda_function.${fnBlock!.labels[1]}.invoke_arn`));
    expect(integ.length, 'one integration').toBe(1);
    expect.soft(/api_id\s*=\s*aws_apigatewayv2_api\.employees_api\.id/.test(integ[0]!.body), 'on the employees API').toBe(true);
    const routes = blocks(tfFiles(), 'resource').filter((b) => b.labels[0] === 'aws_apigatewayv2_route' && b.body.includes(`aws_apigatewayv2_integration.${integ[0]!.labels[1]}.id`));
    expect(routes.map((b) => /route_key\s*=\s*"([^"]+)"/.exec(b.body)?.[1]).sort(), 'exactly the two routes').toEqual(['GET /v1/admin/company/details', 'PATCH /v1/admin/company/details']);
    for (const r of routes) {
      expect.soft(/api_id\s*=\s*aws_apigatewayv2_api\.employees_api\.id/.test(r.body), `${r.labels[1]}: employees API`).toBe(true);
      expect.soft(/authorization_type\s*=\s*"JWT"/.test(r.body) && /authorizer_id\s*=\s*aws_apigatewayv2_authorizer\.employees_api_cognito\.id/.test(r.body), `${r.labels[1]}: the Cognito authoriser`).toBe(true);
    }
    const perms = blocks(tfFiles(), 'resource').filter((b) => b.labels[0] === 'aws_lambda_permission' && b.body.includes(`aws_lambda_function.${fnBlock!.labels[1]}.`));
    expect.soft(perms.map((b) => /source_arn\s*=\s*"([^"]+)"/.exec(b.body)?.[1]), 'one invoke permission, for the employees API only').toEqual(['${aws_apigatewayv2_api.employees_api.execution_arn}/*/*']);
    const web = blocks(tfFiles(), 'resource').filter((b) => /^(aws_lambda_function_url|aws_lambda_event_source_mapping)$/.test(b.labels[0]!) && b.body.includes(fnBlock!.labels[1]!));
    expect.soft(web.length, 'no function URL or event source').toBe(0);
    expect.soft(stripComments(readFileSync(join(REPO, 'infra', 'cloudwatch.tf'), 'utf8')).match(/"\/aws\/lambda\/manageCompany"/g)?.length ?? 0, 'its log group is on the list in cloudwatch.tf, once').toBe(1);
    // OpenAPI and the walk rows.
    const api = yamlLoad(readFileSync(join(REPO, 'api', 'openapi.yaml'), 'utf8')) as any;
    const path = api?.paths?.['/v1/admin/company/details'];
    expect.soft(Object.keys(path ?? {}).filter((k) => ['get', 'put', 'post', 'patch', 'delete'].includes(k)).sort(), 'OpenAPI describes GET and PATCH').toEqual(['get', 'patch']);
    for (const m of ['get', 'patch']) expect.soft([path?.[m]?.['x-tenant'], path?.[m]?.['x-roles']], `${m}: company from the sign-in, Administrators`).toEqual(['token', ['admin']]);
    const walk = JSON.parse(readFileSync(join(REPO, 'scripts', 'tenancy', 'ten-04-rows.json'), 'utf8'));
    expect.soft(walk['GET /v1/admin/company/details'], 'walk row for the read').toEqual({ kind: 'list' });
    expect.soft(walk['PATCH /v1/admin/company/details'], 'walk row for the save').toEqual({ kind: 'create', body: { tenant_id: '$A', version: 0, address: 'walk' }, read: { op: 'GET /v1/admin/company/details' } });
    // CORS unchanged, the declaration matches, the permission check passes (on the pull request that brings the card in).
    const base = baseCommit();
    if (landedAt(base, 'nh-391.spec.ts') && existsSync(join(REPO, 'lambda', 'manageCompany', 'index.mjs')) && gitOk(base, 'lambda/manageCompany/index.mjs')) return;
    const cors = (text: string) => { const m = /resource\s+"aws_apigatewayv2_api"\s+"employees_api"\s*\{[\s\S]*?cors_configuration\s*\{([\s\S]*?)\n\s*\}/.exec(stripComments(text)); return m?.[1]?.replace(/\s+/g, ' ').trim() ?? ''; };
    const apigwNow = readFileSync(join(REPO, 'infra', 'apigateway.tf'), 'utf8');
    expect.soft(cors(apigwNow), 'the employees API\'s CORS block is found').not.toBe('');
    expect.soft(cors(apigwNow), 'CORS unchanged').toBe(cors(git('show', `${base}:infra/apigateway.tf`)));
    const declared = JSON.parse(readFileSync(join(__dirname, 'allow', 'nh-391.json'), 'utf8')) as { card: string; iam?: Array<{ role: string; line: string }> };
    expect(declared.card, 'the declaration is the card\'s').toBe('nh-391');
    const pins = execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'check', '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    expect(pins, 'every guarded change is declared exactly').toMatch(/ok: every guarded change is declared exactly/);
    let check = { status: 0, out: '' };
    try { check.out = execFileSync('python3', [join(REPO, 'scripts', 'ci', 'check-permissions.py'), '--mode', 'enforce', '--base-ref', base], { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }); } catch (e) {
      const err = e as { status?: number; stdout?: string; stderr?: string };
      check = { status: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
    }
    expect(check.status, `scripts/ci/check-permissions.py --mode enforce passes:\n${check.out.slice(-1200)}`).toBe(0);
  });

  test('AC-A13 Logs: on every refusal, error and save, no log line holds a typed value, an email or a token', () => {
    once(); T(4);
    const NAME_X = 'Zq391uniquename Holdings';
    const ADDR_X = '17 Qx391uniquestreet Road';
    const REG_X = 'RQ391/777/07';
    const TOKEN_X = 'eyJnh391token.secret.part';
    const start = world({ cardA: fullA() });
    const runs: Array<[string, Run]> = [
      ['a save', save({ version: 2, name: NAME_X, address: ADDR_X, registration_number: REG_X }, { headers: { authorization: `Bearer ${TOKEN_X}` } }, { world: start })],
      ['field problems', save({ version: 2, name: `${NAME_X}\n`, address: `${ADDR_X}${'x'.repeat(200)}`, registration_number: `${REG_X}${'9'.repeat(40)}` }, {}, { world: start })],
      ['a refused key', save({ version: 2, name: NAME_X, company: ADDR_X }, {}, { world: start })],
      ['a wrong type', save({ version: 2, name: NAME_X, address: [ADDR_X] }, {}, { world: start })],
      ['a stale version', save({ version: 1, name: NAME_X, address: ADDR_X }, {}, { world: start })],
      ['a refused role', save({ version: 2, name: NAME_X }, { claims: claims('hrA') }, { world: start })],
      ['no card', save({ version: 0, name: NAME_X }, { who: 'adminB' }, { world: world({ cardB: card('ten_cccccccccccccccccccccccccc', 'Other') }) })],
      ['a failed transaction', save({ version: 2, name: NAME_X, address: ADDR_X }, {}, { world: start, fail: { service: 'dynamodb', ops: ['TransactWriteItems'], message: `failed ${NAME_X}` } })],
      ['a failed read', read({}, { world: start, fail: { service: 'dynamodb', ops: ['GetItem'], message: 'read failed' } })],
      ['a failed save read', save({ version: 2, address: ADDR_X }, {}, { world: start, fail: { service: 'dynamodb', ops: ['GetItem'], message: 'read failed' } })],
    ];
    for (const [what, r] of runs) {
      const logs = r.logs.join('\n');
      for (const x of [NAME_X, 'Zq391', ADDR_X, 'Qx391', REG_X, 'RQ391', TOKEN_X, 'eyJnh391', ...Object.values(MAIL), '@']) expect.soft(logs, `${what}: no log line holds "${x}"`).not.toContain(x);
    }
    const failedRead = runs.find(([w]) => w === 'a failed read')![1];
    expect.soft([failedRead.status, failedRead.body], 'a read error is 500 Something went wrong').toEqual([500, { error: 'Something went wrong' }]);
    expect.soft(failedRead.logs.some((l) => l.includes(A)), 'and its log line names the company').toBe(true);
  });
});

/** The event for a manageCompany call (the harness's own, for worlds of other cards). */
function eventFor(method: 'GET' | 'PATCH', body: unknown, who: 'adminA' | 'adminB' = 'adminA'): any {
  const e = httpEvent({ authorizer: { jwt: { claims: claims(who) } }, body });
  e.requestContext.http.method = method;
  e.requestContext.http.path = '/v1/admin/company/details';
  e.requestContext.routeKey = `${method} /v1/admin/company/details`;
  e.routeKey = e.requestContext.routeKey;
  e.rawPath = '/v1/admin/company/details';
  return e;
}
const git = (...a: string[]): string => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
function gitOk(base: string, path: string): boolean {
  try { execFileSync('git', ['cat-file', '-e', `${base}:${path}`], { cwd: REPO, stdio: 'pipe' }); return true; } catch { return false; }
}
function landedAt(base: string, file: string): boolean { return gitOk(base, `pepla-web/e2e/acceptance/${file}`); }
function baseCommit(): string {
  const g = (...a: string[]) => git(...a).trim();
  for (const ref of ['origin/develop', 'develop']) { try { return g('merge-base', 'HEAD', ref); } catch { /* next */ } }
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    try { g('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { g('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? g('rev-parse', 'HEAD')); }
    try { return g('rev-parse', 'HEAD^1'); } catch { /* none */ }
  }
  throw new Error('develop is not known (git merge-base HEAD origin/develop): no base');
}

// ---------------------------------------------------------------- AC-A14 On pepla-dev (judged after merge)

test('AC-A14 @pepla-dev The real route on company C: its Administrator (tf-b) reads 200 with company C\'s name, saves the registration number with the version it read, and sees a DETAILS line with its own name; the name is not changed; hr-c gets 403 on both', async ({ page, signIn }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: the other criteria hold the rest before merge.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once per dev run, at desktop.');
  test.setTimeout(6 * 60_000);
  const login = (p: string) => ({ email: process.env[`${p}_EMAIL`] ?? '', password: process.env[`${p}_PASSWORD`] ?? '' });
  const tfB = login('E2E_TF_B');
  const hrC = login('E2E_HR_C');
  expect(tfB.email && tfB.password, 'E2E_TF_B (tf-b, the Administrator of the walk company C) is set').toBeTruthy();
  expect(hrC.email && hrC.password, 'E2E_HR_C (hr-c, HR of company C) is set').toBeTruthy();
  const envText = readFileSync(join(__dirname, '..', '..', 'src', 'environments', 'environment.ts'), 'utf8');
  const api = /employeesApiUrl\s*:\s*['"]([^'"]+)['"]/.exec(envText)?.[1]?.replace(/\/+$/, '');
  expect(api, 'environment.ts names employeesApiUrl').toBeTruthy();
  const tokenOf = async (l: { email: string; password: string }): Promise<string> => {
    let token = '';
    const listen = async (r: import('@playwright/test').Response) => {
      if (!/cognito-idp\.[a-z0-9-]+\.amazonaws\.com/.test(r.url()) || r.request().method() !== 'POST') return;
      try { const b = (await r.json()) as { AuthenticationResult?: { IdToken?: string } }; if (b.AuthenticationResult?.IdToken) token = b.AuthenticationResult.IdToken; } catch { /* not JSON */ }
    };
    page.on('response', listen);
    await forgetSignIn(page);
    await signIn.open();
    await signIn.signInAs(l);
    await expect.poll(() => token, { message: `Cognito hands ${l.email.split('@')[0]} an ID token`, timeout: 30_000 }).not.toBe('');
    page.off('response', listen);
    return token;
  };
  const send = async (method: 'GET' | 'PATCH', t: string, data?: unknown) => {
    const r = await page.request.fetch(`${api}/v1/admin/company/details`, { method, headers: { Authorization: `Bearer ${t}`, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(data === undefined ? {} : { data }) });
    const text = await r.text().catch(() => '');
    let body: any = null; try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status(), body, text };
  };
  const t = await tokenOf(tfB);
  const before = await send('GET', t);
  expect(before.status, `tf-b reads company C's details (${before.text.slice(0, 300)})`).toBe(200);
  expect.soft(before.body?.details?.name, 'company C\'s seeded name').toBe('Company C (walk)');
  const VALUES = ['NH391-DEV-A', 'NH391-DEV-B'];
  const next = before.body?.details?.registration_number === VALUES[0] ? VALUES[1]! : VALUES[0]!;
  const saved = await send('PATCH', t, { version: before.body?.version, registration_number: next });
  expect(saved.status, `one save of the registration number (${saved.text.slice(0, 300)})`).toBe(200);
  const again = await send('GET', t);
  expect(again.status, 'read again').toBe(200);
  expect.soft(again.body?.details?.registration_number, 'the new value').toBe(next);
  expect.soft(again.body?.version, 'version + 1').toBe(Number(before.body?.version) + 1);
  expect.soft(again.body?.details?.name, 'the name is not changed (other dev tests read it)').toBe(before.body?.details?.name);
  const line = (again.body?.history ?? [])[0];
  expect.soft([line?.kind, line?.changes], 'the newest history line is this save').toEqual(['DETAILS', [{ field: 'registration_number', from: before.body?.details?.registration_number ?? null, to: next }]]);
  expect.soft(typeof line?.who === 'string' && line.who.length > 0 && !line.who.includes('@') && !/^[0-9a-f-]{36}$/.test(line.who), `who is tf-b's name, not an id or address (${line?.who})`).toBe(true);
  expect.soft(again.text.includes(tfB.email), 'no address in the answer').toBe(false);
  const h = await tokenOf(hrC);
  const r1 = await send('GET', h);
  const r2 = await send('PATCH', h, { version: again.body?.version, registration_number: 'NH391-HR-REFUSED' });
  expect.soft([r1.status, r2.status], 'hr-c gets 403 on both').toEqual([403, 403]);
  const last = await send('GET', t);
  expect.soft(last.body?.details?.registration_number, 'hr-c changed nothing').toBe(next);
});

void created; void NOW;
