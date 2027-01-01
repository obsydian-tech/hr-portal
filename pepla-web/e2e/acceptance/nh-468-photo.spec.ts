import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO } from './support/infra-harness';
import { A, B, CALLERS } from './support/nh-458/world';
import { MB, locked, noise, policy } from './support/nh-463/pdf';
import { body, line, word } from './support/nh-463/word';
import { DOCX, PDF, SECRETS, answerOf, said, sha } from './support/nh-463/world';
import { L, SIGN, apart, block, blocks, chunk, details, drawn, looks, place, png, scans, sized, text, withBlocks, type Dot, type Look, type Png } from './support/nh-468/photos';
import { ENDING, JPG, PNG, check, type Ask, type Checked, type Run } from './support/nh-468/photo-world';

/**
 * NH-468 (HD-11, red), first part: the check of a file for a question or a reply. Spec onboarding-cards/specs/NH-468.md, sections 4 and 5.2, AC-1 to AC-4 and AC-6; what
 * these tests pin beyond it is in cards/nh-468.md (T-468.n). The rest of the card is in nh-468.spec.ts and nh-468-page.spec.ts.
 *
 * Every file goes through the real call, `POST /v1/help-desk/uploads/{id}/check`, of the function as the build script makes it, with the real photo and PDF libraries. AWS
 * is a stand-in that refuses what the function's role would refuse. How a kept photo LOOKS is judged by the browser, which reads the original and the kept one by itself;
 * what is IN it is judged by its bytes. They run once, at 1280, before merge.
 */
const MEMORY = 1769 * MB;
const LONGEST = 29_000;
const WHITE: Dot = [255, 255, 255, 255];
test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the function itself.'); test.setTimeout(240_000); });

// ================================================================================================ what is true of every check

const PRIVATE = ['Zanele-private', 'help-desk-incoming/', `help-desk/${A}`, `help-desk/${B}`, 'NH468', 'Marigold', 'canary-of-nh463'];
function always(r: Run, problems: string[]): void {
  for (const secret of PRIVATE) if (r.printed.includes(secret)) problems.push(`the log holds "${secret}": ${r.printed.slice(Math.max(0, r.printed.indexOf(secret) - 100)).slice(0, 250)}`);
  for (const c of r.stray) problems.push(`a request outside any call: ${c}`);
  if (r.peak > MEMORY) problems.push(`the function reached ${Math.round(r.peak / MB)} MB of its ${MEMORY / MB}`);
  for (const c of r.checked) {
    for (const a of c.answers) {
      for (const k of a.calls) if (k.error && !/Condition|Cancel/.test(k.error)) problems.push(`${c.ask.name}: ${k.service} ${k.op} ${String(k.key)} failed: ${k.error}`); else if (!['dynamodb', 's3'].includes(k.service)) problems.push(`${c.ask.name}: asked ${k.service} for ${k.op}`);
      if (a.ms > LONGEST) problems.push(`${c.ask.name}: took ${Math.round(a.ms)} ms`);
      if (a.value && !/no-store/i.test(JSON.stringify(a.value.headers ?? {}))) problems.push(`${c.ask.name}: the answer may be stored`);
    }
    if (c.after?.kids) problems.push(`${c.ask.name}: a program was left running`);
  }
}
const same = (x: unknown, y: unknown) => { try { expect(x).toEqual(y); return true; } catch { return false; } };
function refused(c: Checked, want: string | string[], problems: string[]): void {
  const a = c.answers[0]!; const bad = (why: string) => problems.push(`${c.ask.name}: ${why}`);
  if (![want].flat().includes(said(a))) { bad(`${said(a)}, not ${[want].flat().join(' or ')}`); return; }
  if (!same(answerOf(a), { state: 'REFUSED', code: said(a) })) bad(`the answer says more: ${a.value!.body}`);
  if (c.row['state'] !== 'REFUSED' || c.row['code'] !== said(a) || c.row['file']) bad(`the row says ${JSON.stringify(c.row)}`);
  if (c.files.length || a.calls.some((k) => k.service === 's3' && k.write)) bad('a refused file was written');
  if (c.words.length) bad('words of a refused file were written');
}
/** A file that is ready: the answer, the one kept file, its mark and the row, and that no words of it are kept. */
function ready(c: Checked, want: { type: string; name?: RegExp; pages?: number }, problems: string[]): Buffer | null {
  const bad = (why: string) => problems.push(`${c.ask.name}: ${why}`);
  const a = c.answers[0]!;
  if (said(a) !== 'READY') { bad(said(a)); return null; }
  const [kept] = c.files;
  if (c.files.length !== 1 || !kept) { bad(`${c.files.length} files kept`); return null; }
  const name = answerOf(a).file?.name as string;
  const file = { name, type: want.type, size: kept.bytes.length, ...(want.pages ? { pages: want.pages } : {}) };
  if (!same(answerOf(a), { state: 'READY', file })) bad(`answered ${a.value!.body}, not ${JSON.stringify(file)}`);
  if (want.name ? !want.name.test(name) : name !== c.called) bad(`named ${name}`);
  if (kept.type !== want.type || kept.tag !== 'helpdesk=unused') bad(`kept as ${kept.type}, marked ${kept.tag}`);
  const id = kept.key.slice(`help-desk/${c.tenant}/`.length);
  if (!kept.key.startsWith(`help-desk/${c.tenant}/`) || id.includes('/') || id.length < 16 || id.includes(c.id) || kept.key.includes('Zanele')) bad(`kept at ${kept.key}`);
  if (c.row['state'] !== 'READY' || !same(c.row['file'], { ...file, file_id: id, key: kept.key })) bad(`the row says ${JSON.stringify(c.row)}`);
  for (const k of ['maker_sub', 'for', 'name', 'type', 'size', 'created_at', 'expires_at', 'tenant_id', 'upload_id']) if (c.row[k] === undefined) bad(`the row lost its ${k}`);
  if (c.words.length || c.row['words_bytes'] || c.row['parts']) bad('words of a private file were kept');
  return kept.bytes;
}

/** A plain new JPG: only what is needed to show its dots, nothing in front, nothing behind. */
function onlyDots(b: Buffer): string[] {
  const out: string[] = [];
  let all; try { all = blocks(b); } catch (e) { return [`the kept file is no JPG: ${String(e)}`]; }
  for (const m of all.marks) {
    if (m.code === 0xe0) { if (m.data.toString('latin1', 0, 5) !== 'JFIF\0' || m.data.length !== 14) out.push(`a first block that says more: ${m.data.toString('latin1').slice(0, 40)}`); } else if (![0xdb, 0xc0, 0xc1, 0xc2, 0xc4, 0xda, 0xdd].includes(m.code)) out.push(`a section ${m.code.toString(16)}: ${m.data.toString('latin1').slice(0, 40)}`);
  }
  if (all.rest.length) out.push(`${all.rest.length} bytes behind the picture`);
  return out;
}
const inWide = (s: string) => [L(s), Buffer.from(s, 'utf16le'), Buffer.from(s, 'utf16le').swap16()];
type Photo = Ask & { /** Bytes that may be nowhere in the kept file, beside the word NH468. */ gone?: Buffer[]; /** It must look like this one, not like itself. */ as?: Buffer; ending?: RegExp };
/** Every photo is ready, is kept as a plain JPG that looks the same, and nothing planted is in it. */
async function allReady(page: Page, list: Photo[], atOnce = 3): Promise<Checked[]> {
  const problems: string[] = [];
  const r = await check(list, atOnce);
  await page.goto('about:blank');
  const known = new Map<Buffer, Look>();
  const look = async (b: Buffer) => { if (!known.has(b)) known.set(b, (await looks(page, [b]))[0]!); return known.get(b)!; };
  for (const [i, c] of r.checked.entries()) {
    const kept = ready(c, { type: JPG, name: list[i]!.ending ?? /^Zanele-private-\d+\.jpg$/ }, problems);
    if (!kept) continue;
    for (const p of onlyDots(kept)) problems.push(`${c.ask.name}: ${p}`);
    for (const g of [...inWide('NH468'), ...(list[i]!.gone ?? [])]) if (kept.includes(g)) problems.push(`${c.ask.name}: "${g.toString('latin1').slice(0, 30)}" is in the kept file`);
    const [was, is] = [await look(list[i]!.as ?? c.ask.bytes!), await look(kept)]; const far = apart(was, is);
    if (was.w !== is.w || was.h !== is.h) problems.push(`${c.ask.name}: ${is.w} by ${is.h}, not ${was.w} by ${was.h}`);
    if (far.mean > 2.5 || far.worst > 40) problems.push(`${c.ask.name}: does not look the same (${far.mean.toFixed(1)} on average, ${far.worst} at worst)`);
  }
  always(r, problems);
  expect(problems).toEqual([]);
  return r.checked;
}
async function allRefused(list: (Ask & { want: string | string[] })[], atOnce = 4): Promise<Run> {
  const problems: string[] = [];
  const r = await check(list, atOnce);
  r.checked.forEach((c, i) => refused(c, list[i]!.want, problems));
  always(r, problems);
  expect(problems).toEqual([]);
  return r;
}

// ================================================================================================ AC-1

const W = 72; const H = 50;
/** Four colours, a dark bar and a clear corner: no turn or mirror of it is itself. */
const FLAGS: Dot[] = [[200, 40, 40, 255], [40, 170, 60, 255], [40, 70, 200, 255], [220, 190, 50, 255], [20, 20, 30, 255], [90, 10, 140, 0], [0, 0, 0, 255], WHITE];
const flag = (x: number, y: number): Dot => (x > 10 && x < 24 && y > 8 && y < 44 ? FLAGS[4]! : x > 50 && y > 36 ? FLAGS[5]! : FLAGS[(x < W / 2 ? 0 : 1) + (y < H / 2 ? 0 : 2)]!);
const solid = (x: number, y: number): Dot => { const [r, g, b] = flag(x, y); return [r, g, b, 255]; };
const twoTone = (x: number, y: number): Dot => (flag(x, y)[1] > 60 ? WHITE : FLAGS[6]!);
const PNG_KINDS: [string, Partial<Png>][] = [
  ...([1, 2, 4, 8, 16] as const).map((depth): [string, Partial<Png>] => [`grey, ${depth} bit`, { colour: 0, depth, dot: solid }]), ...([8, 16] as const).map((depth): [string, Partial<Png>] => [`colour, ${depth} bit`, { colour: 2, depth, dot: solid }]),
  ['palette, 1 bit', { colour: 3, depth: 1, dot: twoTone, palette: [FLAGS[6]!, WHITE] }], ['palette, 2 bit', { colour: 3, depth: 2, dot: (x, y) => FLAGS[flag(x, y) === FLAGS[4] || flag(x, y) === FLAGS[5] ? 0 : FLAGS.indexOf(flag(x, y))]!, palette: FLAGS.slice(0, 4) }],
  ...([4, 8] as const).map((depth): [string, Partial<Png>] => [`palette with clear parts, ${depth} bit`, { colour: 3, depth, dot: flag, palette: FLAGS }]),
  ...([8, 16] as const).flatMap((depth): [string, Partial<Png>][] => [[`grey with clear parts, ${depth} bit`, { colour: 4, depth, dot: flag }], [`colour with clear parts, ${depth} bit`, { colour: 6, depth, dot: flag }]]),
  ['half clear', { colour: 6, dot: (x, y) => { const [r, g, b, a] = flag(x, y); return [r, g, b, a && 128]; } }],
  ['colour, one colour of it clear', { colour: 2, dot: solid, clear: Buffer.from([0, 200, 0, 40, 0, 40]) }],
];

test('AC-1 every kind of JPG and PNG is ready, kept as a new JPG that looks the same, and marked as not yet used', async ({ page }) => {
  await allReady(page, [
    ...['plain', 'half', 'progressive', 'full-progressive', 'restarts', 'grey', 'grey-progressive', 'print', 'odd', 'long'].map((n) => ({ name: `JPG ${n}`, bytes: drawn(n) })),
    { name: 'JPG for a reply', bytes: drawn('plain'), by: CALLERS.hr, row: { for: 'reply', question_id: 'q-1' } },
    ...PNG_KINDS.flatMap(([name, o]) => [false, true].map((woven) => ({ name: `PNG ${name}${woven ? ', woven' : ''}`, bytes: png({ w: W, h: H, dot: solid, woven, ...o }), type: PNG }))),
    { name: 'PNG of one dot', bytes: png({ w: 1, h: 1, dot: () => FLAGS[2]! }), type: PNG }, { name: 'PNG in a hundred pieces', bytes: png({ w: W, h: H, dot: solid, before: Array.from({ length: 100 }, () => chunk('IDAT')) }), type: PNG },
  ]);
});

test('AC-1 the kept name ends in .jpg, and the rest of the name stays', async ({ page }) => {
  const p = png({ w: W, h: H, dot: solid });
  await allReady(page, [
    { name: 'a PNG', bytes: p, type: PNG, called: 'Zanele-private letter.png', ending: /^Zanele-private letter\.jpg$/ }, { name: 'a PNG in capitals', bytes: p, type: PNG, called: 'Zanele-private.scan.PNG', ending: /^Zanele-private\.scan\.jpg$/i },
    { name: 'a name with two endings', bytes: p, type: PNG, called: 'Zanele-private.png.png', ending: /^Zanele-private\.png\.jpg$/ }, { name: 'a long name', bytes: p, type: PNG, called: `Zanele-private${'x'.repeat(182)}.png`, ending: /^Zanele-privatex{182}\.jpg$/ },
    { name: 'a JPG', bytes: drawn('small'), called: 'Zanele-private Foto é 1.jpg', ending: /^Zanele-private Foto é 1\.jpg$/ }, { name: 'a JPG that ends in jpeg', bytes: drawn('small'), called: 'Zanele-private.jpeg', ending: /^Zanele-private\.jpe?g$/ },
  ]);
});

test('AC-1 photos of exactly 16 million dots, in full colour too, are ready inside the function\'s time and memory', async ({ page }) => {
  await allReady(page, [
    { name: 'full colour', bytes: drawn('16m-full') }, { name: 'full colour, the other way of saving', bytes: drawn('16m-full-progressive') },
    { name: 'full colour, lying down', bytes: withBlocks(drawn('16m-full'), [details({ turn: 6 })]) },
    { name: 'PNG', bytes: big(4000, 4000), type: PNG },
  ], 1);
});
/** A PNG of many dots made row by row, all rows alike; the header can promise something else. */
function big(w: number, h: number, bytes = w * 3): Buffer {
  const row = Buffer.alloc(1 + bytes); for (let i = 0; i < bytes; i += 1) row[1 + i] = [Math.floor((i / bytes) * 200), 120, 60][i % 3]!;
  return Buffer.concat([SIGN, chunk('IHDR', Buffer.concat([Buffer.from([w >>> 24, (w >> 16) & 255, (w >> 8) & 255, w & 255, h >>> 24, (h >> 16) & 255, (h >> 8) & 255, h & 255]), Buffer.from([8, 2, 0, 0, 0])])), chunk('IDAT', deflateSync(Buffer.alloc(row.length * Math.min(h, 20_000), row), { level: 1 })), chunk('IEND')]);
}

test('AC-1 the photo libraries are installed from the function\'s own lock file, each at one exact version', () => {
  const file = (n: string) => JSON.parse(readFileSync(join(REPO, 'lambda/helpDeskReader', n), 'utf8')) as any;
  const asked = { ...file('package.json').dependencies } as Record<string, string>; const kept = file('package-lock.json').packages;
  expect(Object.keys(asked)).toEqual(expect.arrayContaining(['jpeg-js', 'pngjs']));
  for (const [n, v] of Object.entries(asked)) { expect(v, `${n}: an exact version, not a range`).toMatch(/^\d+\.\d+\.\d+$/); expect(kept[`node_modules/${n}`]?.version).toBe(v); }
});

// ================================================================================================ AC-2

const PLACE = place(26, 11, 37_123); const PLACE_LE = place(26, 11, 37_123, true);
const thumb = () => withBlocks(drawn('small'), [block(0xfe, L('NH468-THUMB'))]);
const all = (le = false) => details({
  le, turn: 1, thumb: thumb(), first: [text(0x010f, 'NH468-MAKER'), text(0x0110, 'NH468-PHONE'), text(0x0132, 'NH468 2031:07:19 11:22:33'), text(0x013b, 'NH468-OWNER'), text(0x8298, 'NH468-RIGHTS'), { tag: 0x9c9d, type: 7, value: Buffer.from('NH468-WIDE-OWNER', 'utf16le') }],
  gps: [text(0x0001, 'S'), { tag: 0x0002, type: 5, value: le ? PLACE_LE : PLACE }, text(0x0003, 'E'), { tag: 0x0004, type: 5, value: le ? PLACE_LE : PLACE }, text(0x001d, 'NH468-DAY')],
});
const HIDDEN: [string, Buffer[]][] = [
  ['place, camera, owner, date and a small picture', [all()]], ['the same, numbers the other way round', [all(true)]],
  ['a second block of details', [details({ turn: 1 }), all()]], ['a comment', [block(0xfe, L('NH468-COMMENT'))]], ['three comments', [1, 2, 3].map((n) => block(0xfe, L(`NH468-COMMENT-${n}`)))],
  ['a colour profile', [block(0xe2, L('ICC_PROFILE\0\x01\x01NH468-PROFILE'))]], ['editing notes', [block(0xe1, L('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><a>NH468-EDITED</a></x:xmpmeta>'))]],
  ['a newspaper\'s notes', [block(0xed, L('Photoshop 3.0\x008BIM\x04\x04\0\0\0\0\0\x10NH468-CAPTION--'))]], ['a small picture in the first block', [block(0xe0, Buffer.concat([L('JFXX\0\x10'), thumb()]))]],
  ['a first block with a small picture', [block(0xe0, Buffer.concat([L('JFIF\0\x01\x01\0\0\x01\0\x01\x02\x01'), L('NH468-')]))]], ['blocks of a kind nobody knows', [0xe3, 0xe5, 0xe9, 0xec, 0xef].map((c) => block(c, L(`NH468-${c}`)))],
];

test('AC-2 nothing hidden in a photo is in the kept file: place, camera, owner, date, small picture, comments, profile, notes', async ({ page }) => {
  const gone = [PLACE, PLACE_LE, L('2031:07:19'), drawn('small').subarray(-200, -100)];
  const base = drawn('plain');
  await allReady(page, [
    ...HIDDEN.flatMap(([name, list]) => [{ name, bytes: withBlocks(base, list, name.startsWith('a small picture')), gone, as: base }]),
    { name: 'all of it at once, in the other way of saving', bytes: withBlocks(drawn('progressive'), HIDDEN.flatMap(([, l]) => l)), gone, as: drawn('progressive') },
    { name: 'a comment between the scans', bytes: (() => { const b = drawn('progressive'); const s = blocks(b).marks.filter((m) => m.code === 0xda)[2]!; return Buffer.concat([b.subarray(0, s.at), block(0xfe, L('NH468-BETWEEN')), all(), b.subarray(s.at)]); })(), gone, as: drawn('progressive') },
    { name: 'for a reply', bytes: withBlocks(base, [all()]), gone, as: base, by: CALLERS.hr, row: { for: 'reply', question_id: 'q-1' } },
  ]);
});

test('AC-2 nothing hidden in a PNG is in the kept file', async ({ page }) => {
  const o = { w: W, h: H, dot: solid }; const as = png(o); const exif = all().subarray(10);
  const list: [string, Buffer[]][] = [
    ['words', [chunk('tEXt', L('Author\0NH468-OWNER'))]], ['squeezed words', [chunk('zTXt', Buffer.concat([L('Comment\0\0'), deflateSync(L('NH468-SQUEEZED'))]))]], ['words in another language', [chunk('iTXt', L('XML:com.adobe.xmp\0\0\0\0\0<a>NH468-EDITED</a>'))]],
    ['details', [chunk('eXIf', exif)]], ['the date', [chunk('tIME', Buffer.from([7, 239, 7, 19, 11, 22, 33])), chunk('nhXt', L('NH468-OWN'))]],
  ];
  await allReady(page, [
    ...list.flatMap(([name, c]) => [{ name: `${name}, in front`, bytes: png({ ...o, before: c }), type: PNG, as, gone: [PLACE] }, { name: `${name}, behind`, bytes: png({ ...o, after: c }), type: PNG, as, gone: [PLACE] }]),
  ]);
  // Behind the end of a PNG: refused or gone, never kept.
  const r = await check([{ name: 'words behind the end', bytes: png({ ...o, tail: L('NH468-TAIL') }), type: PNG }, { name: 'a second PNG behind the end', bytes: png({ ...o, tail: png({ ...o, before: list[0]![1] }) }), type: PNG }]); const problems: string[] = [];
  for (const c of r.checked) if (said(c.answers[0]!) === 'READY') { const kept = ready(c, { type: JPG, name: /\.jpg$/ }, problems)!; if (kept) problems.push(...onlyDots(kept)); if (kept?.includes(L('NH468'))) problems.push(`${c.ask.name}: kept`); } else refused(c, 'BROKEN', problems);
  always(r, problems);
  expect(problems).toEqual([]);
});

test('AC-2 a picture hidden in dots that are fully clear does not come out: only white does', async ({ page }) => {
  const secret = (a: number) => (x: number, y: number): Dot => ((x >> 3) + (y >> 3)) % 2 ? [0, 0, 0, a] : [230, 20, 120, a];
  const white = png({ w: W, h: H, dot: () => WHITE });
  const kept = await allReady(page, [
    { name: 'white', bytes: white, type: PNG }, ...([8, 16] as const).flatMap((depth) => [{ name: `colour, ${depth} bit`, bytes: png({ w: W, h: H, colour: 6, depth, dot: secret(0) }), type: PNG }, { name: `grey, ${depth} bit`, bytes: png({ w: W, h: H, colour: 4, depth, dot: secret(0) }), type: PNG }]),
    { name: 'palette', bytes: png({ w: W, h: H, colour: 3, dot: secret(0), palette: [[0, 0, 0, 0], [230, 20, 120, 0]] }), type: PNG }, { name: 'woven', bytes: png({ w: W, h: H, colour: 6, woven: true, dot: secret(0) }), type: PNG },
  ]);
  for (const c of kept) expect(c.files[0]!.sha, `${c.ask.name}: byte for byte what a white picture gives`).toBe(kept[0]!.files[0]!.sha);
});

test('AC-2 a film or a second picture behind the photo is gone, and marks inside it are not counted as scans', async ({ page }) => {
  const base = drawn('plain'); const film = noise(3 * MB, 468); const marks = Buffer.concat(Array.from({ length: 400 }, (_x, i) => Buffer.concat([noise(3000, i + 1), Buffer.from([0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0])])));
  const many = Buffer.concat(Array.from({ length: 300 }, () => Buffer.from([0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0])));
  const second = withBlocks(drawn('odd'), [block(0xfe, L('NH468-SECOND'))]);
  expect(marks.toString('latin1').split('\xff\xda').length).toBeGreaterThan(300);
  await allReady(page, [
    { name: 'a film', bytes: Buffer.concat([base, film]), as: base, gone: [film.subarray(1000, 1040)] }, { name: 'a film with many scan marks', bytes: Buffer.concat([base, marks]), as: base, gone: [marks.subarray(500, 540)] },
    { name: 'the same behind the other way of saving', bytes: Buffer.concat([drawn('progressive'), marks]), as: drawn('progressive') },
    { name: 'many scan marks inside the details', bytes: withBlocks(base, [details({ turn: 1, more: [{ tag: 0x927c, type: 7, value: many }] })]), as: base }, { name: 'many scan marks inside a comment', bytes: withBlocks(base, [block(0xfe, many)]), as: base },
    { name: 'a second picture', bytes: Buffer.concat([base, second]), as: base, gone: [second.subarray(-300, -200)] }, { name: 'a hundred more pictures', bytes: Buffer.concat([base, ...Array.from({ length: 101 }, () => second)]), as: base },
    { name: 'filling bytes in front of the blocks', bytes: withBlocks(base, [Buffer.from([0xff, 0xff, 0xff])], true), as: base },
  ]);
});

test('AC-2 a photo lying down is kept the right way up, all eight ways', async ({ page }) => {
  const ways = [1, 2, 3, 4, 5, 6, 7, 8];
  await allReady(page, [
    ...ways.flatMap((turn) => [false, true].map((le) => ({ name: `way ${turn}, ${le ? 'little' : 'big'} end first`, bytes: withBlocks(drawn('odd'), [details({ turn, le })]) }))),
    ...ways.map((turn) => ({ name: `way ${turn}, among all the rest`, bytes: withBlocks(drawn('progressive'), [details({ turn, thumb: thumb(), thumbTurn: 3, gps: [text(1, 'S')], first: [text(0x010f, 'NH468-MAKER'), text(0x0110, 'NH468-PHONE')], more: [text(0x013b, 'NH468-OWNER')] })], true) })),
    { name: 'the first of two notes counts', bytes: withBlocks(drawn('odd'), [details({ turn: 3 }), details({ turn: 6 })]), as: withBlocks(drawn('odd'), [details({ turn: 3 })]) },
    { name: 'editing notes in front', bytes: withBlocks(drawn('odd'), [HIDDEN.find(([n]) => n === 'editing notes')![1][0]!, details({ turn: 6 })]), as: withBlocks(drawn('odd'), [details({ turn: 6 })]) },
  ]);
});

test('AC-2 a missing or damaged turning note leaves the photo as it is, and none of them makes the check loop', async ({ page }) => {
  const good = details({ turn: 6 }); const at = 10; // where the numbers inside the block start
  const with32 = (place: number, v: number) => { const b = Buffer.from(good); b.writeUInt32BE(v >>> 0, at + place); return b; };
  const cut = (n: number) => block(0xe1, good.subarray(4, 4 + n)); const base = drawn('odd');
  const loop = Buffer.from(details({ first: [text(0x010f, 'x')] })); loop.writeUInt32BE(8, loop.length - 4); // the list that comes next is this same list
  const NOTES: [string, Buffer][] = [
    ['way 0', details({ turn: 0 })], ['way 9', details({ turn: 9 })], ['way 65535', details({ turn: 65535 })], ['none', details({ first: [text(0x010f, 'x')] })], ['an empty list', details()],
    ['no list', cut(6)], ['cut in the first numbers', cut(9)], ['cut before the list', cut(14)], ['cut in the count', cut(15)], ['cut in the line', cut(20)], ['cut in the value', cut(24)],
    ['a list far outside', with32(4, 0x7fffffff)], ['a list outside, by a number below zero', with32(4, 0xffffffff)], ['a list just behind the end', with32(4, good.length - at)], ['a list on top of the header', with32(4, 0)],
    ['a list of 65,535 lines', (() => { const b = Buffer.from(good); b.writeUInt16BE(0xffff, at + 8); b.writeUInt16BE(0x0100, at + 10); return b; })()],
    ['a list that names itself as the next', loop], ['a note about the camera that is this same list', details({ first: [{ tag: 0x8769, type: 4, value: 8 }] })], ['a note about the place that is this same list', details({ first: [{ tag: 0x8825, type: 4, value: 8 }] })],
    ['only the small picture is turned', details({ thumb: thumb(), thumbTurn: 6 })], ['neither end first', (() => { const b = Buffer.from(good); b.write('XX', at, 'latin1'); return b; })()], ['another number than 42', (() => { const b = Buffer.from(good); b.writeUInt16BE(43, at + 2); return b; })()],
  ];
  await allReady(page, NOTES.map(([name, b]) => ({ name, bytes: withBlocks(base, [b]), as: base })));
});

// ================================================================================================ AC-3

test('AC-3 other kinds of files, and files whose bytes are not the kind they say, are refused', async () => {
  const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), L('ftypheic\0\0\0\0mif1heic'), noise(3000, 9)]);
  const other: [string, Buffer][] = [
    ['HEIC', heic], ['AVIF', Buffer.from(heic).fill('avif', 8, 12, 'latin1')], ['WebP', drawn('webp')], ['GIF', drawn('gif')], ['SVG', L('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')], ['SVG with a heading', L('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['a web page', L('<!doctype html><html><body>\xff\xd8\xff</body></html>')], ['BMP', Buffer.concat([L('BM'), noise(500, 3)])], ['TIFF', Buffer.concat([L('II*\0'), noise(500, 4)])], ['words', L('My birth certificate')], ['something in front of a JPG', Buffer.concat([L('\n'), drawn('plain')])],
  ];
  const p = png({ w: W, h: H, dot: solid });
  await allRefused([
    ...other.flatMap(([name, bytes]) => [JPG, PNG].map((type) => ({ name: `${name} as ${ENDING[type]}`, bytes, type, want: 'WRONG_KIND' }))),
    { name: 'a PDF named .jpg', bytes: policy(), type: JPG, want: 'WRONG_KIND' }, { name: 'a Word file named .png', bytes: word(), type: PNG, want: 'WRONG_KIND' }, { name: 'a JPG declared as PNG', bytes: drawn('plain'), type: PNG, want: 'WRONG_KIND' }, { name: 'a PNG declared as JPG', bytes: p, type: JPG, want: 'WRONG_KIND' },
    { name: 'a JPG declared as PDF', bytes: drawn('plain'), type: PDF, want: 'WRONG_KIND' }, { name: 'a PNG declared as Word', bytes: p, type: DOCX, want: 'WRONG_KIND' },
    ...[JPG, PNG].map((type) => ({ name: `an empty file as ${ENDING[type]}`, bytes: Buffer.alloc(0), size: 10, type, want: ['WRONG_KIND', 'BROKEN'] })),
    { name: 'one byte longer than asked for', bytes: drawn('plain'), size: drawn('plain').length - 1, want: 'BROKEN' }, { name: 'one byte shorter', bytes: drawn('plain'), size: drawn('plain').length + 1, want: 'BROKEN' },
  ]);
});

test('AC-3 the size is read from the header before anything is drawn: over 16 million dots or 16,000 on a side is too large', async () => {
  const wide = big(15_000, 15_000); // 225 million dots in a file of a few hundred KB: 900 MB once drawn
  expect(wide.length).toBeLessThan(10 * MB);
  const r = await allRefused([
    { name: 'PNG, just over 16 million', bytes: big(4001, 4000), type: PNG, want: 'TOO_LARGE' }, { name: 'JPG, just over 16 million', bytes: sized(drawn('16m-full'), 4001, 4000), want: 'TOO_LARGE' }, { name: 'PNG, 16,001 wide', bytes: big(16_001, 2), type: PNG, want: 'TOO_LARGE' },
    { name: 'PNG, 16,001 high', bytes: big(2, 16_001), type: PNG, want: 'TOO_LARGE' }, { name: 'JPG, 16,001 wide', bytes: sized(drawn('long'), 16_001, 20), want: 'TOO_LARGE' }, { name: 'JPG, 16,001 high', bytes: sized(drawn('small'), 64, 16_001), want: 'TOO_LARGE' },
    { name: 'PNG, 225 million', bytes: wide, type: PNG, want: 'TOO_LARGE' }, { name: 'JPG, 65,535 by 65,535', bytes: sized(drawn('plain'), 65_535, 65_535), want: 'TOO_LARGE' },
    { name: 'PNG that says four thousand million wide', bytes: png({ w: W, h: H, dot: solid, header: { w: 0xffffffff, h: 1 } }), type: PNG, want: ['TOO_LARGE', 'BROKEN'] },
    ...([[0, 1], [1, 0], [0, 0]] as const).flatMap(([a, b]) => [{ name: `PNG of ${a * W} by ${b * H}`, bytes: png({ w: W, h: H, dot: solid, header: { w: a * W, h: b * H } }), type: PNG, want: ['BROKEN', 'TOO_LARGE'] }, { name: `JPG of ${a * 480} by ${b * 320}`, bytes: sized(drawn('plain'), a * 480, b * 320), want: ['BROKEN', 'TOO_LARGE'] }]),
  ], 1);
  expect(Math.round(r.peak / MB), 'nothing of these was drawn').toBeLessThan(450);
});

test('AC-3 damaged photos are refused: cut, two headers, or more or less in them than the header promises', async () => {
  const o = { w: W, h: H, dot: solid }; const p = png(o); const zero = (n: number) => Buffer.alloc(n);
  const ihdr = (w: number, h: number) => png({ ...o, header: { w, h } }).subarray(8, 33);
  const frame = blocks(drawn('odd')).marks.find((m) => m.code === 0xc0)!; const other = drawn('odd').subarray(frame.at, frame.end);
  await allRefused([
    ...[.3, .6, .9].flatMap((at) => ['plain', 'progressive', 'print'].flatMap((n) => [false, true].map((end) => ({ name: `JPG ${n} cut at ${at}${end ? ', with an end put on' : ''}`, bytes: Buffer.concat([drawn(n).subarray(0, Math.floor(drawn(n).length * at)), end ? Buffer.from([0xff, 0xd9]) : zero(0)]), want: 'BROKEN' })))),
    { name: 'JPG without its end', bytes: drawn('plain').subarray(0, -2), want: 'BROKEN' }, { name: 'JPG of three bytes', bytes: Buffer.from([0xff, 0xd8, 0xff]), want: 'BROKEN' }, { name: 'JPG with no picture', bytes: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), want: 'BROKEN' },
    { name: 'JPG whose header promises more than there is', bytes: sized(drawn('plain'), 960, 640), want: 'BROKEN' }, { name: 'JPG with two headers', bytes: withBlocks(drawn('plain'), [other], true), want: 'BROKEN' },
    { name: 'JPG with a second header behind the first', bytes: (() => { const b = drawn('plain'); const f = blocks(b).marks.find((m) => m.code === 0xc0)!; return Buffer.concat([b.subarray(0, f.end), other, b.subarray(f.end)]); })(), want: 'BROKEN' },
    { name: 'JPG with a block that is longer than the file', bytes: Buffer.concat([drawn('plain').subarray(0, 20), Buffer.from([0xff, 0xe5, 0xff, 0xff]), drawn('plain').subarray(20)]), want: 'BROKEN' },
    ...[.3, .6, .9].map((at) => ({ name: `PNG cut at ${at}`, bytes: p.subarray(0, Math.floor(p.length * at)), type: PNG, want: 'BROKEN' })), { name: 'PNG without its end', bytes: p.subarray(0, -12), type: PNG, want: 'BROKEN' },
    { name: 'PNG that says small and is big', bytes: Buffer.concat([SIGN, ihdr(16, 16), big(4000, 3000).subarray(33)]), type: PNG, want: 'BROKEN' }, { name: 'PNG, woven, that says small and is big', bytes: png({ ...o, woven: true, header: { w: 16, h: 16 } }), type: PNG, want: 'BROKEN' },
    { name: 'PNG with one byte too many', bytes: png({ ...o, raw: (r) => Buffer.concat([r, zero(1)]) }), type: PNG, want: 'BROKEN' }, { name: 'PNG with one byte too few', bytes: png({ ...o, raw: (r) => r.subarray(0, -1) }), type: PNG, want: 'BROKEN' },
    { name: 'PNG with a row too few', bytes: png({ ...o, raw: (r) => r.subarray(0, -(1 + W * 3)) }), type: PNG, want: 'BROKEN' }, { name: 'PNG that unpacks to nothing', bytes: png({ ...o, raw: () => zero(0) }), type: PNG, want: 'BROKEN' }, { name: 'PNG that unpacks to 900 MB', bytes: Buffer.concat([SIGN, ihdr(W, H), big(15_000, 20_000).subarray(33)]), type: PNG, want: 'BROKEN' },
    { name: 'PNG with two headers, small first', bytes: Buffer.concat([SIGN, ihdr(16, 16), p.subarray(8)]), type: PNG, want: 'BROKEN' }, { name: 'PNG with two headers, small last', bytes: Buffer.concat([p.subarray(0, 33), ihdr(16, 16), p.subarray(33)]), type: PNG, want: 'BROKEN' },
    { name: 'PNG of a kind that does not exist', bytes: Buffer.concat([SIGN, chunk('IHDR', Buffer.from([0, 0, 0, W, 0, 0, 0, H, 8, 5, 0, 0, 0])), p.subarray(33)]), type: PNG, want: 'BROKEN' },
    { name: 'PNG with a depth its kind cannot have', bytes: Buffer.concat([SIGN, chunk('IHDR', Buffer.from([0, 0, 0, W, 0, 0, 0, H, 4, 2, 0, 0, 0])), p.subarray(33)]), type: PNG, want: 'BROKEN' }, { name: 'PNG whose picture is no squeezed data', bytes: Buffer.concat([p.subarray(0, 33), chunk('IDAT', noise(400, 5)), chunk('IEND')]), type: PNG, want: 'BROKEN' },
  ], 3);
});

// ================================================================================================ AC-4

test('AC-4 a small black photo of 3,000 scans is refused in time, 101 scans too, 100 are read, and the function goes on as usual', async ({ page }) => {
  const slow = scans(drawn('16m-black-progressive'), 3000); const base = drawn('progressive');
  expect(slow.length).toBeLessThan(10 * MB); expect(blocks(slow).marks.filter((m) => m.code === 0xda).length).toBe(3000);
  const problems: string[] = [];
  const next = (name: string): Ask => ({ name, bytes: drawn('plain') });
  const r = await check([{ name: '3,000 scans', bytes: slow }, next('straight after'), { name: '101 scans', bytes: scans(base, 101) }, { name: '100 scans', bytes: scans(base, 100) }, { name: '2,000 scans on a small photo', bytes: scans(base, 2000) }, next('and after that')], 1);
  const [a, b, c, d, e, f] = r.checked as [Checked, Checked, Checked, Checked, Checked, Checked];
  for (const x of [a, c, e]) refused(x, ['BROKEN', 'TOO_LARGE'], problems);
  for (const x of [b, d, f]) ready(x, { type: JPG }, problems);
  if (d.files[0]) { await page.goto('about:blank'); const [was, is] = await looks(page, [base, d.files[0].bytes]); if (apart(was!, is!).mean > 2.5) problems.push('the photo of 100 scans does not look the same'); }
  if (a.after!.rss > 500 * MB) problems.push(`the function stayed at ${Math.round(a.after!.rss / MB)} MB`);
  always(r, problems);
  expect(problems).toEqual([]);
});

test('AC-4 a photo is read in a program of its own: when that dies it is a refusal, never a fault, and the next photo is ready', async () => {
  const problems: string[] = [];
  const dead = await check([{ name: 'its program is killed', bytes: drawn('16m-full') }, { name: 'the next one, killed too', bytes: big(4000, 4000), type: PNG }], 1, 250);
  for (const c of dead.checked) refused(c, 'BROKEN', problems);
  const r = await check([{ name: 'a big photo', bytes: drawn('16m-full') }, { name: 'an ordinary one straight after', bytes: drawn('plain') }], 1);
  for (const c of r.checked) { ready(c, { type: JPG }, problems); if (c.after!.rss > 500 * MB) problems.push(`${c.ask.name}: the function stayed at ${Math.round(c.after!.rss / MB)} MB: was the photo read in it?`); }
  if (!r.environs.length) problems.push('the check did not run in a program of its own');
  for (const e of r.environs) { const got = e.filter((k) => Object.keys(SECRETS).includes(k) || /^(AWS_|HELP_DESK_|TENANTS_|UPLOAD_|LEGACY_|HOME$|PATH$)/.test(k)); if (got.length) problems.push(`the program was given ${got.join(', ')}`); }
  for (const x of [dead, r]) always(x, problems);
  expect(problems).toEqual([]);
});

// ================================================================================================ AC-6 and section 5.2

test('AC-6 PDF and Word for a question or a reply: the same rules, byte for byte the same file, and no words kept', async () => {
  const good = word({ main: body(line('Marigold Bakery: a letter about me that nobody may search for, not now and not later, in all its twenty words and more.')) });
  const risky = policy({ catalog: '/OpenAction<</S/JavaScript/JS(1)>>' }); const badWord = word({ main: body(line('x')), parts: [{ name: 'word/vbaProject.bin', body: noise(50, 1) }] });
  const problems: string[] = [];
  const REPLY = { by: CALLERS.hr, row: { for: 'reply', question_id: 'q-1' } };
  const asks = [{}, REPLY].flatMap((more): (Ask & { want?: string | string[]; pages?: number })[] => [
    { name: 'a good PDF', bytes: policy(), type: PDF, pages: 2, ...more }, { name: 'a good Word file', bytes: good, type: DOCX, ...more },
    { name: 'a PDF with a password', bytes: locked('sunflower'), type: PDF, want: 'PASSWORD', ...more }, { name: 'a PDF with a script', bytes: risky, type: PDF, want: 'RISKY', ...more }, { name: 'a cut PDF', bytes: policy().subarray(0, 300), type: PDF, want: 'BROKEN', ...more },
    { name: 'a Word file with a macro', bytes: badWord, type: DOCX, want: ['RISKY', 'BROKEN'], ...more }, { name: 'words as a PDF', bytes: L('Leave policy'), type: PDF, want: 'WRONG_KIND', ...more }, { name: 'a web page as Word', bytes: L('<html></html>'), type: DOCX, want: 'WRONG_KIND', ...more },
    { name: 'a Word file named .pdf', bytes: good, type: PDF, want: 'WRONG_KIND', ...more }, { name: 'a PDF named .docx', bytes: policy(), type: DOCX, want: 'WRONG_KIND', ...more },
  ]);
  const r = await check(asks);
  r.checked.forEach((c, i) => {
    const { want, pages } = asks[i]!;
    if (want) { refused(c, want, problems); return; }
    const kept = ready(c, { type: c.type, ...(pages ? { pages } : {}) }, problems);
    if (kept && !kept.equals(c.ask.bytes!)) problems.push(`${c.ask.name}: the kept file is not the checked one`);
  });
  always(r, problems);
  expect(problems).toEqual([]);
});

test('AC-6 a document of the library still refuses a photo and still keeps its words', async () => {
  const doc = { by: CALLERS.hr, row: { for: 'document' } };
  const r = await check([
    { name: 'a JPG as a PDF', bytes: drawn('plain'), type: PDF, ...doc }, { name: 'a PNG as Word', bytes: png({ w: W, h: H, dot: solid }), type: DOCX, ...doc }, { name: 'a JPG as itself', bytes: drawn('plain'), type: JPG, ...doc }, { name: 'a policy', bytes: policy(), type: PDF, ...doc },
  ]);
  const problems: string[] = [];
  for (const c of r.checked.slice(0, 3)) refused(c, 'NOT_PDF_OR_WORD', problems);
  const last = r.checked[3]!;
  expect(said(last.answers[0]!)).toBe('READY'); expect(answerOf(last.answers[0]!).file.has_words, 'its words are kept').toBe(true); expect(last.words.length).toBeGreaterThan(0);
  always(r, problems);
  expect(problems).toEqual([]);
});

test('AC-6 the rules of every check: only its maker, no file yet, too old, once only, and the photo that was read is the one that is kept', async ({ page }) => {
  const [one, two] = [drawn('plain'), drawn('grey')]; const day = 86_400_000; const now = Date.parse('2027-01-08T09:00:00.000Z');
  const file = { file_id: 'fil_made0000000000000000000000000001', name: 'Zanele-private.jpg', type: JPG, size: 10, key: `help-desk/${A}/fil_made0000000000000000000000000001` };
  const r = await check([
    { name: 'no file yet', bytes: null }, { name: 'a day and a minute old', bytes: one, row: { created_at: new Date(now - day - 60_000).toISOString() } }, { name: 'of another person', bytes: one, row: { maker_sub: 'sub-emp2-a' } }, { name: 'HR checks an employee\'s', bytes: one, by: CALLERS.hr, row: { maker_sub: 'sub-emp-a' } },
    { name: 'swapped after it was read', bytes: one, swap: two }, { name: 'two at once', bytes: one, together: 2 }, { name: 'three times', bytes: one, swap: two, again: 3 }, { name: 'refused, twice', bytes: L('no photo'), swap: one, again: 2 }, { name: 'ready before', bytes: one, row: { state: 'READY', file } },
    { name: 'company A', bytes: one, id: 'upl_same', send: { headers: { 'x-tenant-id': B }, body: { tenant_id: B } } }, { name: 'company B', bytes: two, id: 'upl_same', ofB: true, send: { headers: { 'x-tenant-id': A }, body: { tenant_id: A } } },
  ], 1);
  const problems: string[] = []; const [none, old, theirs, byHr, swapped, both, thrice, twice, before, inA, inB] = r.checked as [Checked, Checked, Checked, Checked, Checked, Checked, Checked, Checked, Checked, Checked, Checked];
  expect(answerOf(none.answers[0]!)).toEqual({ error: 'NO_FILE' }); expect(none.answers[0]!.value!.statusCode).toBe(409); expect(none.row['state']).toBe('WAITING');
  expect(answerOf(old.answers[0]!)).toEqual({ error: 'UPLOAD_GONE' }); expect(old.answers[0]!.value!.statusCode).toBe(409);
  for (const c of [theirs, byHr]) expect(c.answers[0]!.value!.statusCode, c.ask.name).toBe(404);
  for (const c of [none, old, theirs, byHr]) expect(c.files, c.ask.name).toEqual([]);
  await page.goto('about:blank'); const [lookOne, lookTwo] = await looks(page, [one, two]);
  for (const [c, was] of [[swapped, lookOne], [thrice, lookOne], [inA, lookOne], [inB, lookTwo]] as const) { const kept = ready(c, { type: JPG }, problems); if (kept && apart(was!, (await looks(page, [kept]))[0]!).mean > 2.5) problems.push(`${c.ask.name}: another photo was kept`); }
  expect(new Set(both.answers.map((a) => a.value!.body)).size, 'two at once get one answer').toBe(1); expect(said(both.answers[0]!)).toBe('READY');
  expect(both.files.map((f) => f.key), 'the row names a kept file').toContain(both.row['file'].key); expect(both.files.every((f) => f.tag === 'helpdesk=unused')).toBe(true);
  expect(both.files.find((f) => f.key === both.row['file'].key)!.bytes.length).toBe(both.row['file'].size);
  refused(twice, 'WRONG_KIND', problems);
  for (const c of [thrice, twice]) { expect(new Set(c.answers.map((a) => a.value!.body)).size, `${c.ask.name}: the same answer`).toBe(1); expect(c.answers.slice(1).some((a) => a.calls.some((k) => k.service === 's3' || k.write)), `${c.ask.name}: nothing read or written again`).toBe(false); }
  expect(answerOf(before.answers[0]!)).toEqual({ state: 'READY', file: { name: file.name, type: JPG, size: 10 } }); expect(before.answers[0]!.calls.some((k) => k.service === 's3' || k.write)).toBe(false);
  expect(sha(inA.files[0]!.bytes)).not.toBe(sha(inB.files[0]!.bytes));
  r.checked = r.checked.filter((c) => c !== none);
  expect(r.printed.split('HELP_DESK_FILE_NOT_READ').length - 1, 'one line for the file that could not be read').toBe(1);
  always(r, problems);
  expect(problems).toEqual([]);
});
