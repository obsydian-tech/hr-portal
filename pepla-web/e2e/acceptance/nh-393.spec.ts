import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { load as yamlLoad } from 'js-yaml';
import { REPO, blocks, stripComments, tfFiles } from './support/infra-harness';
import { ON_DEV, expect, test } from './support/fixtures';
import { forgetSignIn } from './support/sign-in-again';
import { MAIL, PERSON, read as readDetails } from './support/nh-391/world';
import {
  A, B, BASE, DOCUMENTS, FOLDER, LOGOS, MB, NAME, NOW, SUB, TENANTS, WAITING, after, awsCalls, bundle, bytesAt, card, cardOf, cardRow, changesOf, claims, historyOf,
  link, myCompany, objects, picture, remove, s3Calls, save, spies, waiting, world, writes, type Row, type Run, type World,
} from './support/nh-393/world';

/**
 * NH-393 (MT-07) step A, lock nh-393: the company logo server and its stores. Spec: onboarding-cards/specs/NH-393.md step A, AC-A1 to
 * AC-A13 (spec check round 2 passed: M-1, M-2, N-1). Contract the tests pin beyond the spec's words: cards/nh-393.md (T-393A.x).
 *
 * AC-A1 to AC-A12 run the real companyLogo handler, built as CI builds it (python3 scripts/ci/build-lambdas.py companyLogo, so the
 * packages are the ones its package-lock.json installs), once per call in a fresh Node process against a fake AWS whose S3 holds bytes
 * (support/nh-393/world.ts), with recording spies on the handler's own zlib, pngjs and jpeg-js; the real pngjs and jpeg-js run on the
 * fixture pictures in support/nh-393/pictures (made once by make-pictures.py; see its README). AC-A8 runs the real getCompanyModules;
 * AC-A9 also the real manageCompany read; AC-A11 reads the Terraform, OpenAPI, walk rows and runs the pins and permission checks.
 * Nothing reaches AWS or any AI. They run once, at 1280, before merge. AC-A13 is the one dev test (real role, buckets, distribution,
 * CORS, packages and a second company), once per dev run at desktop, on the walk company C; it ends with no logo.
 * Companies A ("Kestrel Freight (Pty) Ltd") and B ("Umoya Water Co") are nh-391's. The clock of every run is 15 Dec 2026 08:00 UTC.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers or reads files.');
const T = (n = 4) => test.setTimeout(n * 60_000);
const say = (r: Run): string => `${r.status} ${r.raw.slice(0, 400)}${r.error ? ` threw ${r.error.name}: ${r.error.message.slice(0, 900)}` : ''}`;
const s = (v: string) => ({ S: v });
const ops = (r: Run) => awsCalls(r).map((c) => `${c.service}:${c.op}`);

// The words (spec "Words"; all "to confirm", tested as written).
const W5 = (n: string) => `This file is ${n} MB. Choose a file up to 1 MB.`;
const W6B = 'This is not a PNG or JPG file. Choose a PNG or JPG.';
const W7 = 'This picture is too large. Choose one up to 4000 by 4000 pixels.';
const W8 = 'This picture could not be read. Choose another file.';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ESC = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ADDRESS = (company: string, name: 'header' | 'large') => new RegExp(`^${ESC(BASE)}/logos/${company}/([0-9a-f]{32})/${name}\\.png$`);
const OLD = 'a0a0a0a0b1b1b1b1c2c2c2c2d3d3d3d3';
const OTHER = 'f9f9f9f9e8e8e8e8d7d7d7d7c6c6c6c6';
const UP = '3f2b6c1e-8a4d-4c2e-9b1f-0d5e7a9c3b21';
const UP_B = '7d1e5a90-2c3b-4f8e-a6d7-1b2c3d4e5f60';
const BOX = { header: { w: 324, h: 52 }, large: { w: 436, h: 68 } };
const NEVER = ['tEXt', 'iTXt', 'zTXt', 'tIME', 'iCCP', 'eXIf'];

/** Company A's card holding everything a logo save must leave alone: details, a version, a colour, modules, status. */
const fullA = (over: Row = {}): Row => card(A, NAME.A, {
  founding: { BOOL: true }, modules: { SS: ['onboarding', 'recruitment'] }, created_by: s('arn:aws:sts::424556617428:assumed-role/nh393-operator/t'), how: s('naleko-script'),
  registration_number: s('2019/123456/07'), address: s('12 Harbour Road, Durban'), size: s('SMALL'), details_version: { N: '2' },
  colour: s('00668D'), colour_use: s('everywhere'), colour_shades: { M: { light: { M: { header: s('00668D') } }, dark: { M: { header: s('3B8DB6') } } } }, ...over,
});
/** A world where A's card has logo OLD and the pictures store holds its two copies. */
function withOld(over: Row = {}): World {
  const w = world({ cardA: fullA({ logo_id: s(OLD), ...over }) });
  const png = picture('small-120x40.png').toString('base64');
  w.s3.buckets[LOGOS] = { [`logos/${A}/${OLD}/header.png`]: { b64: png, contentType: 'image/png' }, [`logos/${A}/${OLD}/large.png`]: { b64: png, contentType: 'image/png' } };
  return w;
}

// ---- reading a PNG the server wrote (our own small reader, not the package under test) -------------------------------------------
type Chunk = { type: string; data: Buffer };
function chunks(buf: Buffer): Chunk[] {
  const out: Chunk[] = [];
  let at = 8;
  while (at + 8 <= buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString('latin1', at + 4, at + 8);
    out.push({ type, data: buf.subarray(at + 8, at + 8 + len) });
    at += 12 + len;
    if (type === 'IEND') break;
  }
  return out;
}
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const isPng = (b?: Buffer) => Boolean(b && b.length > 8 && b.subarray(0, 8).equals(SIG));
function head(b: Buffer) { const d = chunks(b)[0]!.data; return { width: d.readUInt32BE(0), height: d.readUInt32BE(4), depth: d[8]!, colour: d[9]!, interlace: d[12]! }; }
/** RGBA of one pixel of an 8-bit, non-interlaced, RGB or RGBA PNG. */
function pixel(b: Buffer, x: number, y: number): number[] {
  const h = head(b);
  const ch = h.colour === 6 ? 4 : h.colour === 2 ? 3 : 0;
  if (!ch || h.depth !== 8 || h.interlace !== 0) throw new Error(`the test reader takes 8-bit RGB(A) non-interlaced PNGs (this one: ${JSON.stringify(h)})`);
  const raw = inflateSync(Buffer.concat(chunks(b).filter((c) => c.type === 'IDAT').map((c) => c.data)));
  const stride = h.width * ch;
  let prev = Buffer.alloc(stride);
  let row = Buffer.alloc(stride);
  for (let r = 0; r <= y; r++) {
    const f = raw[r * (stride + 1)]!;
    const line = raw.subarray(r * (stride + 1) + 1, (r + 1) * (stride + 1));
    row = Buffer.alloc(stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? row[i - ch]! : 0; const up = prev[i]!; const c = i >= ch ? prev[i - ch]! : 0;
      const p = a + up - c; const pa = Math.abs(p - a); const pb = Math.abs(p - up); const pc = Math.abs(p - c);
      const pred = [0, a, up, (a + up) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? up : c][f]!;
      row[i] = (line[i]! + pred) & 0xff;
    }
    prev = row;
  }
  const px = [...row.subarray(x * ch, x * ch + ch)];
  return ch === 3 ? [...px, 255] : px;
}
/** Adam7: the exact unpacked size of an interlaced 8-bit RGBA picture (the cap the spec asks for). */
function adam7Size(w: number, h: number, bytesPerPixel: number): number {
  let n = 0;
  for (const [x0, y0, dx, dy] of [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const) {
    const pw = w > x0 ? Math.ceil((w - x0) / dx) : 0; const ph = h > y0 ? Math.ceil((h - y0) / dy) : 0;
    if (pw && ph) n += (1 + pw * bytesPerPixel) * ph;
  }
  return n;
}
/** A valid PNG padded with a private ancillary chunk to exactly `size` bytes (made at run time, T-393A.3). */
function paddedTo(size: number): Buffer {
  const small = picture('small-120x40.png');
  const len = size - small.length - 12;
  const data = Buffer.alloc(len, 0x61);
  const type = Buffer.from('nhPd', 'latin1');
  const c = Buffer.alloc(12 + len);
  c.writeUInt32BE(len, 0); type.copy(c, 4); data.copy(c, 8);
  c.writeUInt32BE(crc32(Buffer.concat([type, data])), 8 + len);
  return Buffer.concat([small.subarray(0, 33), c, small.subarray(33)]);
}
function crc32(b: Buffer): number {
  let c = ~0;
  for (const byte of b) { c ^= byte; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c >>> 0;
}

/** Ask for a link as `who`, put `bytes` where it points, save; the three runs. */
function upload(bytes: Buffer, o: { world?: World; who?: 'adminA' | 'adminB'; type?: string } = {}) {
  const type = o.type ?? 'image/png';
  const l = link({ contentType: type, fileSize: bytes.length }, { who: o.who }, { world: o.world });
  const id = l.body?.uploadId as string;
  const company = o.who === 'adminB' ? B : A;
  const w = waiting(o.world ?? world(), company, id, bytes, type);
  const r = save({ uploadId: id }, { who: o.who }, { world: w });
  return { link: l, id, before: w, save: r };
}
/** The planted card row without logo_id, as text. */
const cardTextWithout = (w: { tables: World['tables'] }, id: string) => JSON.stringify(Object.fromEntries(Object.entries(cardRow(w, id) ?? {}).filter(([k]) => k !== 'logo_id').sort(([x], [y]) => x.localeCompare(y))));

test.describe('NH-393 step A: the company logo server (runs the built handler once per call, at 1280)', () => {
  test('AC-A1 A PNG and a JPG are saved clean: link under waiting/<A>/, two new PNGs under logos/<A>/<32 hex>/ that fit their boxes, keep the shape, carry no text, time, profile or Exif chunk, keep transparency; the waiting file gone; the card holds the new logo_id and every other attribute byte-equal', () => {
    once(); T(6);
    const b = bundle();
    expect(b.built, `CI builds companyLogo: python3 scripts/ci/build-lambdas.py companyLogo (${b.log})`).toBe(true);
    const start = world({ cardA: fullA() });
    for (const [file, type, w, h, transparent] of [['wide-600x100.png', 'image/png', 600, 100, true], ['square-1200.jpg', 'image/jpeg', 1200, 1200, false], ['banner-1200x60.png', 'image/png', 1200, 60, true], ['small-120x40.png', 'image/png', 120, 40, false]] as const) {
      const bytes = picture(file);
      const u = upload(bytes, { world: start, type });
      expect(u.link.status, `${file}: the link (${say(u.link)})`).toBe(200);
      const signed = u.link.calls.find((c) => String(c.op).startsWith('presign:'));
      expect.soft(signed?.bucket, `${file}: signed for the waiting place`).toBe(WAITING);
      expect.soft(signed?.key, `${file}: key waiting/<A>/<uploadId>`).toBe(`waiting/${A}/${u.id}`);
      expect(u.save.status, `${file}: the save (${say(u.save)})`).toBe(200);
      const header = String(u.save.body?.logo?.header ?? '');
      const large = String(u.save.body?.logo?.large ?? '');
      const id = ADDRESS(A, 'header').exec(header)?.[1];
      expect(id, `${file}: header address ${header}`).toBeTruthy();
      expect.soft(ADDRESS(A, 'large').exec(large)?.[1], `${file}: large address, same logo id`).toBe(id);
      const done = after(u.save);
      expect.soft(objects(done, LOGOS), `${file}: the pictures store holds exactly the two new copies`).toEqual([`logos/${A}/${id}/header.png`, `logos/${A}/${id}/large.png`]);
      for (const [name, box] of [['header', BOX.header], ['large', BOX.large]] as const) {
        const out = bytesAt(done, LOGOS, `logos/${A}/${id}/${name}.png`);
        expect(isPng(out), `${file} ${name}: a PNG`).toBe(true);
        const hd = head(out!);
        expect.soft(hd.width <= box.w && hd.height <= box.h, `${file} ${name}: ${hd.width} x ${hd.height} fits ${box.w} x ${box.h}`).toBe(true);
        expect.soft(hd.width <= w && hd.height <= h, `${file} ${name}: never larger than the original`).toBe(true);
        // T-393A.14: within 1 percent, or (a thin banner, where whole pixels cannot hold 1 percent) within one pixel of the exact shape.
        const shapeKept = Math.abs(hd.width / hd.height - w / h) / (w / h) <= 0.01 || Math.abs(hd.height - (hd.width * h) / w) <= 1 || Math.abs(hd.width - (hd.height * w) / h) <= 1;
        expect.soft(shapeKept, `${file} ${name}: the shape kept within 1 percent or one pixel (${hd.width} x ${hd.height})`).toBe(true);
        expect.soft(hd.width === box.w || hd.height === box.h || (hd.width === w && hd.height === h), `${file} ${name}: as large as the box allows`).toBe(true);
        expect.soft(chunks(out!).map((c) => c.type).filter((t) => NEVER.includes(t)), `${file} ${name}: no text, time, profile or Exif chunk`).toEqual([]);
        expect.soft(out!.includes(Buffer.from('NH393-')), `${file} ${name}: nothing of the uploaded file's data`).toBe(false);
        expect.soft(out!.equals(bytes), `${file} ${name}: not the uploaded bytes`).toBe(false);
        if (transparent) expect.soft(pixel(out!, 0, 0)[3], `${file} ${name}: the transparent corner stays transparent`).toBe(0);
        expect.soft(pixel(out!, Math.floor(hd.width / 2), Math.floor(hd.height / 2))[3], `${file} ${name}: the middle is drawn`).toBe(255);
      }
      const puts = s3Calls(u.save).filter((c) => c.op === 'PutObject');
      expect.soft(puts.map((c) => [c.bucket, (c as any).contentType]), `${file}: two puts, each image/png, into the pictures store`).toEqual([[LOGOS, 'image/png'], [LOGOS, 'image/png']]);
      expect.soft(objects(done, WAITING), `${file}: the waiting file is gone`).toEqual([]);
      expect.soft(cardOf(done, A)?.['logo_id'], `${file}: the card holds the new logo id`).toBe(id);
      expect.soft(cardTextWithout(done, A), `${file}: every other card attribute byte-equal (details, details_version, colour, status, modules, tenant_id, created_*)`).toBe(cardTextWithout(start, A));
      expect.soft(cardOf(done, B), `${file}: B's card untouched`).toEqual(cardOf(start, B));
    }
  });

  test('AC-A2 Refused files: kind by contents (SVG, PDF, HTML, GIF under PNG/JPG names), size by bytes (body never read when stored over 1 MB), picture size from the header before any unpacking or decoding, an interlaced bomb refused with a capped unpacking and pngjs never called, a broken CRC and a cut JPG; 16 million pixels and a real interlaced PNG accepted', () => {
    once(); T(10);
    const start = world({ cardA: fullA() });
    const refused = (what: string, r: Run, words: string) => {
      expect.soft([r.status, r.body], `${what}: 400 with the words (${say(r)})`).toEqual([400, { problems: { logo: words } }]);
      expect.soft(writes(r).length, `${what}: nothing written to the card`).toBe(0);
      expect.soft(cardRow(after(r), A), `${what}: A's card unchanged`).toEqual(cardRow(start, A));
      expect.soft(objects(after(r), LOGOS), `${what}: nothing in the pictures store`).toEqual([]);
      expect.soft(s3Calls(r).filter((c) => c.op === 'PutObject').length, `${what}: no put at all`).toBe(0);
      expect.soft(objects(after(r), WAITING), `${what}: the waiting file deleted`).toEqual([]);
    };
    const at = (bytes: Buffer, type = 'image/png') => save({ uploadId: UP }, {}, { world: waiting(start, A, UP, bytes, type) });
    // Kind by contents, never by name or declared type.
    for (const [file, type] of [['svg-named.png', 'image/png'], ['pdf-named.jpg', 'image/jpeg'], ['html-named.jpg', 'image/jpeg'], ['picture.gif', 'image/png']] as const) {
      const r = at(picture(file), type);
      refused(file, r, W6B);
      expect.soft(spies(r).filter((c) => /^(pngjs|jpeg)\./.test(String(c.op))).map((c) => c.op), `${file}: no decoder called`).toEqual([]);
    }
    const asJpeg = at(picture('wide-600x100.png'), 'image/jpeg');
    expect.soft(asJpeg.status, `a real PNG declared image/jpeg is judged by its bytes and saved (${say(asJpeg)})`).toBe(200);
    // Size by bytes: over 1 MB is refused from the stored size, before the body is read.
    const over = paddedTo(MB + 1);
    expect(over.length, 'the padded file is 1,048,577 bytes').toBe(MB + 1);
    const big = at(over);
    refused('1,048,577 bytes', big, W5('1.1'));
    expect.soft(big.calls.filter((c) => c.op === 'GetObject:body').length, '1,048,577 bytes: the body is never read').toBe(0);
    const exact = at(paddedTo(MB));
    expect.soft(exact.status, `exactly 1,048,576 bytes is not refused for size (${say(exact)})`).toBe(200);
    // Picture size from the header, before unpacking or decoding.
    for (const file of ['header-5000x100.png', 'header-4000x4001.png', 'header-20000x20000.png', 'header-5000x5000.jpg']) {
      const r = at(picture(file), file.endsWith('.jpg') ? 'image/jpeg' : 'image/png');
      refused(file, r, W7);
      expect.soft(spies(r).map((c) => c.op), `${file}: refused before any unpacking or decoding (no zlib, pngjs or jpeg-js call)`).toEqual([]);
    }
    // 4,000 x 4,000 = 16,000,000 pixels, under 1 MB: accepted, inside 20 s.
    const most = at(picture('big-4000x4000.png'));
    expect.soft(most.status, `4,000 x 4,000 is accepted (${say(most)})`).toBe(200);
    expect.soft(most.ms ?? Infinity, `4,000 x 4,000 finishes inside 20 s (${most.ms} ms)`).toBeLessThan(20_000);
    // The interlaced bomb: 0.6 MB, a 100 x 100 header, interlace 1, one IDAT that unpacks to about 600 MB.
    const bombBytes = picture('bomb-interlaced-100x100.png');
    expect(head(bombBytes), 'the bomb is a 100 x 100 interlaced RGBA PNG').toEqual({ width: 100, height: 100, depth: 8, colour: 6, interlace: 1 });
    const bomb = at(bombBytes);
    refused('the interlaced bomb', bomb, W8);
    const inflates = spies(bomb).filter((c) => String(c.op).startsWith('zlib.'));
    const cap = adam7Size(100, 100, 4);
    expect.soft(inflates.length >= 1, 'the bomb: the handler unpacks it itself').toBe(true);
    expect.soft(inflates.every((c) => typeof (c as any).maxOutputLength === 'number' && (c as any).maxOutputLength > 0 && (c as any).maxOutputLength <= cap), `the bomb: every unpacking is capped at the size the header allows (${cap} bytes): ${JSON.stringify(inflates)}`).toBe(true);
    expect.soft(spies(bomb).filter((c) => String(c.op).startsWith('pngjs.')).map((c) => c.op), 'the bomb: pngjs is never called').toEqual([]);
    expect.soft(bomb.growthMB ?? Infinity, `the bomb: memory grows by at most 64 MB during the check (${bomb.growthMB} MB)`).toBeLessThanOrEqual(64);
    // A real interlaced PNG passes the cap and is re-drawn.
    const il = at(picture('interlaced-300x100.png'));
    expect.soft(il.status, `a real interlaced 300 x 100 PNG is accepted (${say(il)})`).toBe(200);
    const ilId = ADDRESS(A, 'header').exec(String(il.body?.logo?.header ?? ''))?.[1];
    const ilOut = ilId ? bytesAt(after(il), LOGOS, `logos/${A}/${ilId}/header.png`) : undefined;
    expect.soft(isPng(ilOut) && head(ilOut!).interlace, 'and re-drawn as a non-interlaced PNG').toBe(0);
    expect.soft(isPng(ilOut) && Math.abs(head(ilOut!).width / head(ilOut!).height - 3) <= 0.03, 'with its shape kept').toBe(true);
    const ilCaps = spies(il).filter((c) => String(c.op).startsWith('zlib.'));
    expect.soft(ilCaps.some((c) => (c as any).maxOutputLength === adam7Size(300, 100, 4)), `the real interlaced PNG is unpacked with the exact Adam7 size as the cap (${JSON.stringify(ilCaps)})`).toBe(true);
    // A broken CRC, and a JPG cut in half.
    refused('a broken CRC', at(picture('broken-crc.png')), W8);
    refused('a JPG cut in half', at(picture('square-1200-half.jpg'), 'image/jpeg'), W8);
    const jpg = at(picture('square-1200.jpg'), 'image/jpeg');
    const dec = spies(jpg).find((c) => c.op === 'jpeg.decode') as any;
    expect.soft(dec?.opts && [dec.opts.maxResolutionInMP, dec.opts.maxMemoryUsageInMB], `jpeg-js decodes with its own limits: 16 MP, 256 MB (${JSON.stringify(dec?.opts)})`).toEqual([16, 256]);
  });

  test('AC-A3 The upload link: only image/png and image/jpeg, 1 to 1,048,576 bytes; signed PUT with content-type and content-length signed, 900 s, key waiting/<sign-in company>/<new uuid>; tenant_id, key or bucket in the body is NOT_ALLOWED; no card read', () => {
    once(); T(4);
    for (const type of ['image/svg+xml', 'image/gif', 'application/pdf', 'image/webp', 'text/html', 'IMAGE/PNG']) {
      const r = link({ contentType: type, fileSize: 100 });
      expect.soft([r.status, r.body], `${type}: 400 with the words (${say(r)})`).toEqual([400, { problems: { logo: W6B } }]);
      expect.soft(ops(r), `${type}: no link signed, no AWS call`).toEqual([]);
    }
    const tooBig = link({ contentType: 'image/png', fileSize: MB + 1 });
    expect.soft([tooBig.status, tooBig.body], `1,048,577 bytes (${say(tooBig)})`).toEqual([400, { problems: { logo: W5('1.1') } }]);
    expect.soft(ops(tooBig), '1,048,577 bytes: nothing signed').toEqual([]);
    const threeMb = link({ contentType: 'image/jpeg', fileSize: 3355443 });
    expect.soft(threeMb.body, '3,355,443 bytes says 3.2 MB (rounded up to one decimal)').toEqual({ problems: { logo: W5('3.2') } });
    for (const size of [0, '100', -1, 1.5, null]) {
      const r = link({ contentType: 'image/png', fileSize: size });
      expect.soft([r.status, r.body], `fileSize ${JSON.stringify(size)} (${say(r)})`).toEqual([400, { error: 'BAD_VALUE', field: 'fileSize' }]);
      expect.soft(ops(r), `fileSize ${JSON.stringify(size)}: no AWS call`).toEqual([]);
    }
    for (const [body, fields] of [
      [{ contentType: 'image/png', fileSize: 100, tenant_id: B }, ['tenant_id']],
      [{ contentType: 'image/png', fileSize: 100, key: `waiting/${B}/x` }, ['key']],
      [{ contentType: 'image/png', fileSize: 100, bucket: 'other', url: 'https://x.example' }, ['bucket', 'url']],
    ] as const) {
      const r = link(body);
      expect.soft([r.status, r.body], `${fields.join(', ')}: NOT_ALLOWED (${say(r)})`).toEqual([400, { error: 'NOT_ALLOWED', fields: [...fields] }]);
      expect.soft(ops(r), `${fields.join(', ')}: no AWS call`).toEqual([]);
    }
    for (const [type, size] of [['image/png', 1], ['image/jpeg', MB]] as const) {
      const r = link({ contentType: type, fileSize: size });
      expect(r.status, `${type} ${size} bytes (${say(r)})`).toBe(200);
      const signed = r.calls.filter((c) => String(c.op).startsWith('presign:')) as any[];
      expect(signed.length, 'one signed link').toBe(1);
      expect.soft(signed[0].op, 'a signed PUT').toBe('presign:PutObject');
      expect.soft(signed[0].bucket, 'into the waiting place').toBe(WAITING);
      expect.soft(UUID.test(r.body?.uploadId), `uploadId is a lower-case UUID (${r.body?.uploadId})`).toBe(true);
      expect.soft(signed[0].key, 'key waiting/<A>/<uploadId>').toBe(`waiting/${A}/${r.body?.uploadId}`);
      expect.soft(signed[0].expiresIn, '900 s').toBe(900);
      expect.soft([signed[0].putContentType, signed[0].putContentLength], 'the type and size are bound into the signature').toEqual([type, size]);
      expect.soft([...(signed[0].signableHeaders ?? [])].sort(), 'content-type and content-length are signed headers').toEqual(expect.arrayContaining(['content-length', 'content-type']));
      expect.soft(r.body, 'the answer').toEqual({ url: expect.any(String), uploadId: r.body?.uploadId, expiresIn: 900, headers: { 'Content-Type': type } });
      expect.soft(r.calls.filter((c) => c.service === 'dynamodb').length, 'no card read or write').toBe(0);
    }
    const two = [link({ contentType: 'image/png', fileSize: 9 }), link({ contentType: 'image/png', fileSize: 9 })].map((r) => r.body?.uploadId);
    expect.soft(two[0] !== two[1], 'each link gets a new uploadId').toBe(true);
  });

  test('AC-A4 Replace and remove: a second save gives a new logo_id and addresses, deletes the old two copies and writes one line { logo, old, new }; DELETE removes logo_id and both copies and writes { logo, old, null }; a second DELETE answers { logo: null } with no write and no line; a body on DELETE is NOT_ALLOWED', () => {
    once(); T(5);
    const start = withOld();
    const u = upload(picture('wide-600x100.png'), { world: start });
    expect(u.save.status, say(u.save)).toBe(200);
    const id = ADDRESS(A, 'header').exec(String(u.save.body?.logo?.header))?.[1];
    expect(id && id !== OLD, 'a new logo id').toBe(true);
    const one = after(u.save);
    expect.soft(objects(one, LOGOS), 'the old two copies deleted, the new two in place').toEqual([`logos/${A}/${id}/header.png`, `logos/${A}/${id}/large.png`]);
    const lines = historyOf(one, A).filter((l) => !historyOf(start, A).some((o) => o['sk'] === l['sk']));
    expect.soft(lines.length, 'one new history line').toBe(1);
    expect.soft(lines[0] && changesOf(lines[0]), 'logo from old to new').toEqual([{ field: 'logo', from: OLD, to: id }]);
    const del = remove({}, { world: one });
    expect.soft([del.status, del.body], `DELETE (${say(del)})`).toEqual([200, { logo: null }]);
    const two = after(del);
    expect.soft('logo_id' in (cardOf(two, A) ?? {}), 'the card has no logo_id').toBe(false);
    expect.soft(cardTextWithout(two, A), 'nothing else on the card changed').toBe(cardTextWithout(start, A));
    expect.soft(objects(two, LOGOS), 'both copies deleted').toEqual([]);
    const lines2 = historyOf(two, A).filter((l) => !historyOf(one, A).some((o) => o['sk'] === l['sk']));
    expect.soft(lines2.map(changesOf), 'one line, logo from new to null').toEqual([[{ field: 'logo', from: id, to: null }]]);
    const again = remove({}, { world: two });
    expect.soft([again.status, again.body], 'a second DELETE').toEqual([200, { logo: null }]);
    expect.soft(writes(again).length, 'no write').toBe(0);
    expect.soft(s3Calls(again).filter((c) => c.op !== 'GetObject').length, 'no S3 change').toBe(0);
    expect.soft(historyOf(after(again), A).length, 'no line').toBe(historyOf(two, A).length);
    const withBody = remove({ body: { logo_id: OLD } }, { world: withOld() });
    expect.soft([withBody.status, withBody.body], `DELETE with a body key (${say(withBody)})`).toEqual([400, { error: 'NOT_ALLOWED', fields: ['logo_id'] }]);
    expect.soft(writes(withBody).length + s3Calls(withBody).length, 'and nothing changed').toBe(0);
  });

  test('AC-A5 One transaction and the order: card update and line in one TransactWriteItems; a refused transaction leaves the card and lines, deletes the new copies, 500; new copies put before the card moves, old ones deleted after; logo_id moved between read and write is 409 CHANGED with the latest; the card gone is 404', () => {
    once(); T(6);
    const start = withOld();
    const u = upload(picture('wide-600x100.png'), { world: start });
    expect(u.save.status, say(u.save)).toBe(200);
    const w = writes(u.save);
    expect(w.map((c) => c.op), 'one write: a transaction').toEqual(['TransactWriteItems']);
    const items = ((w[0]?.input as any)?.TransactItems ?? []) as any[];
    expect.soft(items.map((i) => Object.keys(i)[0]).sort(), 'it holds the card Update and the line Put').toEqual(['Put', 'Update']);
    expect.soft(items.find((i) => i.Update)?.Update?.Key, 'the Update is A\'s card').toEqual({ pk: s(`TENANT#${A}`), sk: s('PROFILE') });
    expect.soft(String(items.find((i) => i.Put)?.Put?.Item?.sk?.S ?? ''), 'the Put is a history line').toMatch(/^HISTORY#2026-12-15T08:00:00\.000Z#[0-9A-HJKMNP-TV-Z]{26}$/);
    const seq = u.save.calls.filter((c) => c.service === 's3' || c.service === 'dynamodb').map((c) => `${c.op} ${c.key ?? ''}`);
    const ix = (re: RegExp) => seq.findIndex((x) => re.test(x));
    const lastIx = (re: RegExp) => seq.map((x, i) => (re.test(x) ? i : -1)).filter((i) => i >= 0).pop() ?? -1;
    const tx = ix(/^TransactWriteItems/);
    expect.soft(lastIx(/^PutObject logos\//) >= 0 && lastIx(/^PutObject logos\//) < tx, `both new copies are put before the card moves (${seq.join(' | ')})`).toBe(true);
    expect.soft(ix(new RegExp(`^DeleteObject logos/${A}/${OLD}/`)) > tx, 'the old copies are deleted after').toBe(true);
    // A refused transaction.
    const failWorld = waiting(start, A, UP, picture('wide-600x100.png'));
    const failed = save({ uploadId: UP }, {}, { world: failWorld, fail: { service: 'dynamodb', ops: ['TransactWriteItems'], message: 'nh393 refused' } });
    expect.soft([failed.status, failed.body], `a refused transaction (${say(failed)})`).toEqual([500, { error: 'Something went wrong' }]);
    expect.soft(cardRow(after(failed), A), 'the card unchanged').toEqual(cardRow(start, A));
    expect.soft(historyOf(after(failed), A).length, 'no line').toBe(historyOf(start, A).length);
    expect.soft(objects(after(failed), LOGOS), 'the new copies deleted, the old ones kept').toEqual([`logos/${A}/${OLD}/header.png`, `logos/${A}/${OLD}/large.png`]);
    // Another save wins between read and write.
    const raced = save({ uploadId: UP }, {}, { world: failWorld, extra: { raceBeforeWrite: { table: TENANTS, match: { pk: s(`TENANT#${A}`), sk: s('PROFILE') }, replace: fullA({ logo_id: s(OTHER) }) } } });
    expect.soft([raced.status, raced.body], `logo_id moved: 409 with the latest (${say(raced)})`).toEqual([409, { error: 'CHANGED', logo: { header: `${BASE}/logos/${A}/${OTHER}/header.png`, large: `${BASE}/logos/${A}/${OTHER}/large.png` } }]);
    expect.soft(objects(after(raced), LOGOS), '409: the new copies deleted').toEqual([`logos/${A}/${OLD}/header.png`, `logos/${A}/${OLD}/large.png`]);
    expect.soft(cardOf(after(raced), A)?.['logo_id'], '409: the card keeps the winner').toBe(OTHER);
    expect.soft(historyOf(after(raced), A).length, '409: no line').toBe(historyOf(start, A).length);
    const removedRace = remove({}, { world: start, extra: { raceBeforeWrite: { table: TENANTS, match: { pk: s(`TENANT#${A}`), sk: s('PROFILE') }, replace: fullA({ logo_id: s(OTHER) }) } } });
    expect.soft([removedRace.status, removedRace.body?.error, removedRace.body?.logo?.large], `DELETE raced: 409 with the latest (${say(removedRace)})`).toEqual([409, 'CHANGED', `${BASE}/logos/${A}/${OTHER}/large.png`]);
    // The card gone between read and write (stamped for another company).
    const gone = save({ uploadId: UP }, {}, { world: failWorld, extra: { raceBeforeWrite: { table: TENANTS, match: { pk: s(`TENANT#${A}`), sk: s('PROFILE') }, replace: card('ten_cccccccccccccccccccccccccc', 'Moved', { pk: s(`TENANT#${A}`), sk: s('PROFILE'), logo_id: s(OLD) }) } } });
    expect.soft([gone.status, gone.body], `the card is another company's by the write: 404 (${say(gone)})`).toEqual([404, { error: 'Not found' }]);
    expect.soft(objects(after(gone), LOGOS), '404: the new copies deleted').toEqual([`logos/${A}/${OLD}/header.png`, `logos/${A}/${OLD}/large.png`]);
  });

  test('AC-A6 Roles and company B: HR, manager, employee, guest, tick-only, an access token and no company get 403 on all three routes with no AWS call; B\'s link is under waiting/<B>/; B saving A\'s uploadId is 404 and A\'s card, waiting file and logo stay; B\'s DELETE never touches A; nothing of A in a B answer', () => {
    once(); T(6);
    const start = withOld();
    const withA = waiting(start, A, UP, picture('wide-600x100.png'));
    const refusedClaims: Array<[string, Record<string, unknown>]> = [
      ['HR', claims('hrA')],
      ['manager', claims('adminA', { 'cognito:groups': '[manager]' })],
      ['employee', claims('adminA', { 'cognito:groups': '[employee]' })],
      ['guest', claims('adminA', { 'cognito:groups': '[guest]' })],
      ['tick only', claims('adminA', { 'cognito:groups': '[perm-recruitment]' })],
      ['access token', claims('adminA', { token_use: 'access' })],
      ['no groups', claims('adminA', { 'cognito:groups': '' })],
      ['admin as part of a word', claims('adminA', { 'cognito:groups': '[administrators]' })],
    ];
    for (const [who, c] of refusedClaims) {
      for (const [route, r] of [
        ['link', link({ contentType: 'image/png', fileSize: 100 }, { claims: c }, { world: withA })],
        ['save', save({ uploadId: UP }, { claims: c }, { world: withA })],
        ['remove', remove({ claims: c }, { world: withA })],
      ] as const) {
        expect.soft([r.status, r.body], `${who} ${route}: 403 (${say(r)})`).toEqual([403, { error: 'Forbidden' }]);
        expect.soft(ops(r), `${who} ${route}: no AWS call`).toEqual([]);
      }
    }
    for (const [route, r] of [
      ['link', link({ contentType: 'image/png', fileSize: 100 }, { who: 'none' }, { world: withA })],
      ['save', save({ uploadId: UP }, { who: 'none' }, { world: withA })],
      ['remove', remove({ who: 'none' }, { world: withA })],
    ] as const) {
      expect.soft(r.status, `no company on the sign-in, ${route}: 403`).toBe(403);
      expect.soft(ops(r), `no company, ${route}: no AWS call`).toEqual([]);
    }
    // Company B.
    const bLink = link({ contentType: 'image/png', fileSize: 100 }, { who: 'adminB', query: { tenant_id: A, tenantId: A }, headers: { 'x-tenant-id': A } }, { world: withA });
    expect(bLink.status, say(bLink)).toBe(200);
    expect.soft((bLink.calls.find((c) => String(c.op).startsWith('presign:')) as any)?.key, 'B\'s link is under waiting/<B>/, whatever the query and headers say').toBe(`waiting/${B}/${bLink.body?.uploadId}`);
    const bSave = save({ uploadId: UP }, { who: 'adminB', query: { tenant_id: A } }, { world: withA });
    expect.soft([bSave.status, bSave.body], `B saving A's uploadId: 404 (${say(bSave)})`).toEqual([404, { error: 'Not found' }]);
    expect.soft(s3Calls(bSave).filter((c) => /^(GetObject|HeadObject)$/.test(String(c.op))).map((c) => c.key), 'B only ever looks in its own space').toEqual([`waiting/${B}/${UP}`]);
    expect.soft(objects(after(bSave), WAITING), 'A\'s waiting file stays').toEqual([`waiting/${A}/${UP}`]);
    expect.soft(cardRow(after(bSave), A), 'A\'s card unchanged').toEqual(cardRow(withA, A));
    expect.soft(objects(after(bSave), LOGOS), 'A\'s logo stays').toEqual(objects(withA, LOGOS));
    const bNamed = save({ uploadId: UP, tenant_id: A }, { who: 'adminB' }, { world: withA });
    expect.soft([bNamed.status, bNamed.body], 'a company in the save body is NOT_ALLOWED').toEqual([400, { error: 'NOT_ALLOWED', fields: ['tenant_id'] }]);
    // B with its own file in B's space saves only to B.
    const bOwn = save({ uploadId: UP_B }, { who: 'adminB' }, { world: waiting(withA, B, UP_B, picture('small-120x40.png')) });
    expect.soft(bOwn.status, `B saves its own logo (${say(bOwn)})`).toBe(200);
    expect.soft(String(bOwn.body?.logo?.header ?? ''), 'B\'s address is under logos/<B>/').toMatch(ADDRESS(B, 'header'));
    expect.soft(cardRow(after(bOwn), A), 'A\'s card unchanged by B\'s save').toEqual(cardRow(withA, A));
    expect.soft(s3Calls(bOwn).filter((c) => /^(PutObject|DeleteObject)$/.test(String(c.op))).every((c) => String(c.key).startsWith(`logos/${B}/`) || String(c.key) === `waiting/${B}/${UP_B}`), 'B writes and deletes only B\'s keys').toBe(true);
    const bDel = remove({ who: 'adminB', body: undefined }, { world: withA });
    expect.soft([bDel.status, bDel.body], `B's DELETE (B has no logo): 200 { logo: null } (${say(bDel)})`).toEqual([200, { logo: null }]);
    expect.soft(cardOf(after(bDel), A)?.['logo_id'], 'A\'s logo_id stays').toBe(OLD);
    expect.soft(objects(after(bDel), LOGOS), 'A\'s files stay').toEqual(objects(withA, LOGOS));
    for (const [what, r] of [['link', bLink], ['save', bSave], ['named', bNamed], ['own', bOwn], ['delete', bDel]] as const) {
      for (const x of [A, OLD, NAME.A, UP]) if (!(what === 'save' && x === UP)) expect.soft(r.raw.includes(x), `B's ${what} answer holds nothing of A (${x})`).toBe(false);
    }
  });

  test('AC-A7 The documents store is never touched: across link, save, refusal, replace, remove and company B, every S3 call is to the waiting place under waiting/ or the pictures store under logos/; the documents store records no call and keeps its file', () => {
    once(); T(5);
    const start = withOld();
    const runs: Run[] = [];
    const u = upload(picture('wide-600x100.png'), { world: start });
    expect([u.link.status, u.save.status], `the link and the save work, so the calls below are real (${say(u.save)})`).toEqual([200, 200]);
    expect(s3Calls(u.save).filter((c) => c.op === 'PutObject').length, 'the save puts its copies').toBe(2);
    runs.push(u.link, u.save);
    runs.push(save({ uploadId: UP }, {}, { world: waiting(start, A, UP, picture('svg-named.png')) }));
    runs.push(save({ uploadId: UP }, {}, { world: waiting(start, A, UP, paddedTo(MB + 1)) }));
    const del = remove({}, { world: after(u.save) });
    runs.push(del);
    runs.push(upload(picture('square-1200.jpg'), { world: start, who: 'adminB', type: 'image/jpeg' }).save);
    runs.push(save({ uploadId: UP }, {}, { world: waiting(start, A, UP, picture('wide-600x100.png')), fail: { service: 'dynamodb', ops: ['TransactWriteItems'], message: 'x' } }));
    for (const r of runs) {
      for (const c of s3Calls(r)) {
        const ok = (c.bucket === WAITING && String(c.key).startsWith('waiting/')) || (c.bucket === LOGOS && String(c.key).startsWith('logos/'));
        expect.soft(ok, `S3 ${c.op} ${c.bucket}/${c.key} is in the waiting place under waiting/ or the pictures store under logos/`).toBe(true);
        expect.soft(c.bucket, 'never the documents store').not.toBe(DOCUMENTS);
      }
      expect.soft(objects(after(r), DOCUMENTS), 'the documents store keeps exactly its file').toEqual(['uploads/emp-1/NATIONAL_ID/doc_1_id.pdf']);
      expect.soft(Object.keys(after(r).s3.buckets).sort(), 'no other bucket appears').toEqual([DOCUMENTS, LOGOS, WAITING].sort());
    }
  });

  test('AC-A8 The "my company" read: a valid logo_id answers logo { header, large } from LOGO_BASE_URL, the card\'s company and logo_id; no logo, no key and the answer otherwise as before; ../x, ABC, 31 hex, a slash or upper case: no key, one log line with the company id only, 200; one table read', () => {
    once(); T(4);
    const id = '0123456789abcdef0123456789abcdef';
    const without = myCompany({}, { world: world({ cardA: fullA() }) });
    const withLogo = myCompany({}, { world: world({ cardA: fullA({ logo_id: s(id) }) }) });
    expect(withLogo.status, say(withLogo)).toBe(200);
    expect.soft(withLogo.body?.logo, 'logo { header, large }').toEqual({ header: `${BASE}/logos/${A}/${id}/header.png`, large: `${BASE}/logos/${A}/${id}/large.png` });
    const { logo: _l, ...rest } = withLogo.body ?? {};
    expect.soft(rest, 'the rest of the answer as with no logo').toEqual(without.body);
    expect.soft('logo' in (without.body ?? {}), 'no logo: no logo key').toBe(false);
    expect.soft(withLogo.calls.filter((c) => c.service === 'dynamodb').map((c) => c.op), 'one table read').toEqual(['GetItem']);
    const plainCard = myCompany({}, { world: world() });
    expect.soft(Object.keys(plainCard.body ?? {}).sort(), 'a card with no colour and no logo answers name and paused only').toEqual(['name', 'paused']);
    for (const bad of ['../x', 'ABC', '0123456789abcdef0123456789abcde', '0123456789abcdef/123456789abcdef', '0123456789ABCDEF0123456789ABCDEF', `${id}0`, '']) {
      const r = myCompany({}, { world: world({ cardA: fullA({ logo_id: s(bad) }) }) });
      expect.soft(r.status, `logo_id ${JSON.stringify(bad)}: 200 (${say(r)})`).toBe(200);
      expect.soft('logo' in (r.body ?? {}), `logo_id ${JSON.stringify(bad)}: no logo key`).toBe(false);
      const lines = r.logs.filter((l) => /Company logo unreadable/.test(l));
      expect.soft(lines.length, `logo_id ${JSON.stringify(bad)}: one "Company logo unreadable" line`).toBe(1);
      expect.soft(lines[0]?.includes(A), 'naming the company').toBe(true);
      if (bad.length > 3) expect.soft(r.logs.some((l) => l.includes(bad)), 'never the stored value').toBe(false);
    }
    const quiet = myCompany({}, { world: world({ cardA: fullA({ logo_id: s(id) }) }) });
    expect.soft(quiet.logs.filter((l) => /logo/i.test(l)), 'a valid logo logs nothing about it').toEqual([]);
    const bRead = myCompany({ who: 'adminB' }, { world: world({ cardA: fullA({ logo_id: s(id) }) }) });
    expect.soft(bRead.raw.includes(id) || 'logo' in (bRead.body ?? {}), 'company B\'s read never carries A\'s logo').toBe(false);
  });

  test('AC-A9 History: each change writes exactly one DETAILS line holding only { field: "logo", from, to }, by the caller\'s sub; no address, size, file name or person data on it; the company details read answers it with who as for any DETAILS line', () => {
    once(); T(5);
    const start = withOld();
    const u = upload(picture('wide-600x100.png'), { world: start });
    const id = ADDRESS(A, 'header').exec(String(u.save.body?.logo?.header))?.[1];
    const LATER = '2026-12-15T08:05:00.000Z'; // the remove five minutes later, so "newest first" has one answer
    const del = remove({}, { world: after(u.save), now: LATER });
    for (const [what, before, r, change, at] of [['save', start, u.save, { field: 'logo', from: OLD, to: id }, NOW], ['remove', after(u.save), del, { field: 'logo', from: id, to: null }, LATER]] as const) {
      const fresh = (after(r).tables[TENANTS] ?? []).filter((row) => String(row['sk']?.S).startsWith('HISTORY#') && !(before.tables[TENANTS] ?? []).some((o) => o['sk']?.S === row['sk']?.S));
      expect(fresh.length, `${what}: exactly one new line`).toBe(1);
      const line = fresh[0]!;
      expect.soft(Object.keys(line).sort(), `${what}: the line's attributes`).toEqual(['at', 'by', 'changes', 'kind', 'pk', 'sk', 'tenant_id']);
      expect.soft([line['pk']?.S, line['tenant_id']?.S, line['kind']?.S, line['by']?.S, line['at']?.S], `${what}: on A, DETAILS, by the sub, at the clock`).toEqual([`TENANT#${A}`, A, 'DETAILS', SUB.adminA, at]);
      expect.soft(changesOf({ changes: line['changes']?.L }), `${what}: changes`).toEqual([change]);
      const text = JSON.stringify(line);
      for (const x of [BASE, 'logos/', 'waiting', '.png', String(picture('wide-600x100.png').length), MAIL.adminA, PERSON.adminA, UP]) expect.soft(text.includes(x), `${what}: the line holds no ${x}`).toBe(false);
    }
    const shown = readDetails({}, { world: { tables: after(del).tables, cognito: after(del).cognito } as any });
    expect(shown.status, `the company details read (${shown.raw.slice(0, 300)})`).toBe(200);
    const logoLines = (shown.body?.history ?? []).filter((h: any) => (h.changes ?? []).some((c: any) => c.field === 'logo'));
    expect.soft(logoLines.map((h: any) => [h.kind, h.who, h.changes]), 'both lines, newest first, with the Administrator\'s name').toEqual([
      ['DETAILS', PERSON.adminA, [{ field: 'logo', from: id, to: null }]],
      ['DETAILS', PERSON.adminA, [{ field: 'logo', from: OLD, to: id }]],
    ]);
  });

  test('AC-A10 Logs: no log line holds an upload address, a signed URL, a file\'s bytes or the uploaded file\'s name; refusals log the company id and the route', () => {
    once(); T(5);
    const start = withOld();
    const FILE_NAME = 'Qz393-secret-logo-name.png';
    const wide = picture('wide-600x100.png');
    const runs: Array<[string, Run]> = [];
    const u = upload(wide, { world: start });
    runs.push(['link', u.link], ['save', u.save]);
    runs.push(['link with a file name', link({ contentType: 'image/png', fileSize: 100, fileName: FILE_NAME })]);
    runs.push(['save with a file name', save({ uploadId: UP, fileName: FILE_NAME }, {}, { world: waiting(start, A, UP, wide) })]);
    runs.push(['refused kind', save({ uploadId: UP }, {}, { world: waiting(start, A, UP, picture('svg-named.png')) })]);
    runs.push(['refused pixels', save({ uploadId: UP }, {}, { world: waiting(start, A, UP, picture('header-5000x100.png')) })]);
    runs.push(['refused bomb', save({ uploadId: UP }, {}, { world: waiting(start, A, UP, picture('bomb-interlaced-100x100.png')) })]);
    runs.push(['failed transaction', save({ uploadId: UP }, {}, { world: waiting(start, A, UP, wide), fail: { service: 'dynamodb', ops: ['TransactWriteItems'], message: `failed ${FILE_NAME}` } })]);
    runs.push(['failed read', save({ uploadId: UP }, {}, { world: waiting(start, A, UP, wide), fail: { service: 's3', ops: ['GetObject'], message: `read failed https://${WAITING}.s3.amazonaws.com/waiting/${A}/${UP}` } })]);
    runs.push(['remove', remove({}, { world: after(u.save) })]);
    runs.push(['refused role', link({ contentType: 'image/png', fileSize: 100 }, { claims: claims('hrA') })]);
    const signedUrl = String(u.link.body?.url ?? 'no-url');
    const headB64 = wide.subarray(0, 48).toString('base64').slice(0, 40);
    for (const [what, r] of runs) {
      const logs = r.logs.join('\n');
      for (const x of [signedUrl, 'X-Amz-Signature', 'be17fakesignature', 'amazonaws.com', FILE_NAME, 'Qz393', headB64, 'NH393-METADATA', '<svg', 'IHDR']) expect.soft(logs.includes(x), `${what}: no log line holds "${x.slice(0, 60)}"`).toBe(false);
    }
    for (const [what, r] of runs.filter(([w]) => /refused kind|refused pixels|refused bomb|failed transaction|failed read/.test(w))) {
      expect.soft(r.logs.some((l) => l.includes(A) && l.includes('/v1/admin/company/logo')), `${what}: a log line names the company and the route (${r.logs.join(' | ').slice(0, 400)})`).toBe(true);
    }
    const failedRead = runs.find(([w]) => w === 'failed read')![1];
    expect.soft([failedRead.status, failedRead.body], 'a failed waiting-place read is 500 Something went wrong').toEqual([500, { error: 'Something went wrong' }]);
  });

  test('AC-A11 Permissions exact: the role holds exactly the A3 lines (declared); nothing on the documents store, no GetObject or ListBucket on the pictures store; one kms read-list line; the pictures store policy only lets this distribution GetObject logos/*; both buckets block public access; the waiting place expires after 1 day and its CORS has the documents store\'s count and origins; three routes with the Cognito authoriser; OpenAPI and walk rows; API CORS unchanged; the function loads only packages it ships, with a package-lock.json', async () => {
    once(); T(8);
    const all = blocks(tfFiles(), 'resource');
    const res = (type: string, label: string) => all.find((b) => b.labels[0] === type && b.labels[1] === label);
    const body = (type: string, label: string) => stripComments(res(type, label)?.body ?? '');
    const iam = JSON.parse(execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'iam', '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
    // The function, its role and its one policy.
    const fn = all.find((b) => b.labels[0] === 'aws_lambda_function' && /function_name\s*=\s*"companyLogo"/.test(b.body));
    expect(fn, 'a function named companyLogo').toBeTruthy();
    const fb = stripComments(fn!.body);
    expect.soft([/runtime\s*=\s*"nodejs22\.x"/.test(fb), /memory_size\s*=\s*1024\b/.test(fb), /timeout\s*=\s*20\b/.test(fb), /"x86_64"/.test(fb)], 'Node 22, 1024 MB, 20 s, x86_64').toEqual([true, true, true, true]);
    for (const k of ['TENANTS_TABLE', 'LOGO_WAITING_BUCKET', 'LOGO_BUCKET', 'LOGO_BASE_URL']) expect.soft(new RegExp(`\\b${k}\\s*=`).test(fb), `setting ${k}`).toBe(true);
    expect.soft(/LOGO_WAITING_BUCKET\s*=\s*aws_s3_bucket\.logo_waiting\.(bucket|id)/.test(fb) && /LOGO_BUCKET\s*=\s*aws_s3_bucket\.company_logos\.(bucket|id)/.test(fb), 'the two buckets by name').toBe(true);
    expect.soft(/LOGO_BASE_URL\s*=\s*"https:\/\/\$\{aws_cloudfront_distribution\.company_logos\.domain_name\}"/.test(fb), 'LOGO_BASE_URL is the logos distribution').toBe(true);
    expect.soft(/UPLOAD_BUCKET|document_uploads/.test(fb), 'no documents store setting').toBe(false);
    const roleLabel = /role\s*=\s*aws_iam_role\.([\w-]+)\.arn/.exec(fb)?.[1] ?? '';
    expect.soft(/name\s*=\s*"naleko-companyLogo-role"/.test(body('aws_iam_role', roleLabel)), 'its own role naleko-companyLogo-role').toBe(true);
    expect.soft(all.filter((b) => b.labels[0] === 'aws_lambda_function' && new RegExp(`aws_iam_role\\.${roleLabel}\\.arn`).test(b.body)).map((b) => b.labels[1]), 'no other function uses the role').toEqual([fn!.labels[1]]);
    const policyOwners = Object.keys(iam.owners).filter((k) => /aws_iam_role_policy(_attachment)?\./.test(k) && (iam.owners[k].lines ?? []).some((l: string) => new RegExp(`role = aws_iam_role\\.${roleLabel}\\.(name|id)`).test(l)));
    expect(policyOwners.length, `one policy on the role (${policyOwners.join(', ')})`).toBe(1);
    const lines: string[] = (iam.owners[policyOwners[0]!].lines ?? []).filter((l: string) => /^(Allow|Deny) /.test(l)).sort();
    const TEN = 'aws_dynamodb_table.tenants.arn';
    const LG = '{"ForAllValues:StringLike":{"dynamodb:LeadingKeys":["TENANT#*"]}}';
    const LOG = 'arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/companyLogo:*';
    const WAIT = '${aws_s3_bucket.logo_waiting.arn}/waiting/*';
    const PICS = '${aws_s3_bucket.company_logos.arn}/logos/*';
    expect(lines, 'exactly the A3 lines').toEqual([
      `Allow dynamodb:GetItem ${TEN} ${LG}`, `Allow dynamodb:PutItem ${TEN} ${LG}`, `Allow dynamodb:UpdateItem ${TEN} ${LG}`,
      `Allow logs:CreateLogGroup ${LOG} null`, `Allow logs:CreateLogStream ${LOG} null`, `Allow logs:PutLogEvents ${LOG} null`,
      `Allow s3:DeleteObject ${PICS} null`, `Allow s3:DeleteObject ${WAIT} null`, `Allow s3:GetObject ${WAIT} null`, `Allow s3:PutObject ${PICS} null`, `Allow s3:PutObject ${WAIT} null`,
      'Allow xray:PutTelemetryRecords * null', 'Allow xray:PutTraceSegments * null',
    ].sort());
    expect.soft(Object.keys(iam.owners).filter((k) => k !== policyOwners[0] && /policy|attachment/.test(k) && (iam.owners[k].lines ?? []).some((l: string) => new RegExp(`aws_iam_role\\.${roleLabel}\\.(name|id)`).test(l))), 'no other policy or attachment on the role').toEqual([]);
    // The key: one line on dynamodb_read_role_arns, none on allowed_role_arns.
    const kms = Object.entries(iam.owners).find(([k]) => /module\.kms_pii$/.test(k))?.[1] as { lines?: string[] } | undefined;
    const listOf = (name: string) => (kms?.lines ?? []).find((l) => l.startsWith(`${name} = [`)) ?? '';
    const roleArn = `aws_iam_role.${roleLabel}.arn`;
    expect.soft(listOf('dynamodb_read_role_arns').split(',').filter((x) => x.replace(/[[\]\s]/g, '').endsWith(roleArn)).length, 'once on the key\'s read list').toBe(1);
    expect.soft(listOf('allowed_role_arns').includes(roleArn), 'not on the key\'s encrypt list').toBe(false);
    // The two buckets.
    for (const b of ['logo_waiting', 'company_logos']) {
      expect.soft(res('aws_s3_bucket', b), `bucket ${b}`).toBeTruthy();
      expect.soft(/\bcount\s*=/.test(body('aws_s3_bucket', b)), `${b}: made in every environment (no count)`).toBe(false);
      const pab = body('aws_s3_bucket_public_access_block', b);
      expect.soft(['block_public_acls', 'ignore_public_acls', 'block_public_policy', 'restrict_public_buckets'].every((k) => new RegExp(`${k}\\s*=\\s*true`).test(pab)) && new RegExp(`aws_s3_bucket\\.${b}\\.(id|bucket)`).test(pab), `${b}: all four public access blocks true`).toBe(true);
      expect.soft(/object_ownership\s*=\s*"BucketOwnerEnforced"/.test(body('aws_s3_bucket_ownership_controls', b)), `${b}: BucketOwnerEnforced`).toBe(true);
      expect.soft(/sse_algorithm\s*=\s*"AES256"/.test(body('aws_s3_bucket_server_side_encryption_configuration', b)), `${b}: SSE-S3`).toBe(true);
      expect.soft(all.some((x) => x.labels[0] === 'aws_s3_bucket_notification' && new RegExp(`aws_s3_bucket\\.${b}\\.`).test(x.body)), `${b}: no bucket notification`).toBe(false);
    }
    expect.soft(/naleko-people-\$\{var\.environment\}-logo-waiting-\$\{var\.aws_account_id\}/.test(body('aws_s3_bucket', 'logo_waiting')), 'the waiting place\'s name').toBe(true);
    expect.soft(/naleko-people-\$\{var\.environment\}-company-logos-\$\{var\.aws_account_id\}/.test(body('aws_s3_bucket', 'company_logos')), 'the pictures store\'s name').toBe(true);
    expect.soft(/prevent_destroy\s*=\s*true/.test(body('aws_s3_bucket', 'company_logos')), 'the pictures store is kept from destroy').toBe(true);
    const life = body('aws_s3_bucket_lifecycle_configuration', 'logo_waiting');
    expect.soft(/status\s*=\s*"Enabled"/.test(life) && /expiration\s*\{\s*days\s*=\s*1\s*\}/.test(life.replace(/\s+/g, ' ')), `the waiting place expires every object after 1 day (${life.replace(/\s+/g, ' ').slice(0, 200)})`).toBe(true);
    expect.soft(/\bprefix\s*=\s*"[^"]+"/.test(life), 'the expiry is not limited to a prefix').toBe(false);
    // The waiting place's CORS: the documents store's count and origins (r1 M-1), PUT only.
    const docCors = body('aws_s3_bucket_cors_configuration', 'document_uploads');
    const logoCors = body('aws_s3_bucket_cors_configuration', 'logo_waiting');
    const countOf = (t: string) => /\bcount\s*=\s*([^\n]+)/.exec(t)?.[1]?.replace(/\s+/g, '') ?? '';
    const originsOf = (t: string) => (/allowed_origins\s*=\s*\[([^\]]*)\]/.exec(t)?.[1] ?? '').split(',').map((x) => x.trim()).filter(Boolean).sort();
    expect.soft(countOf(logoCors), 'the waiting place CORS has the documents store\'s count (off in prod)').toBe(countOf(docCors));
    expect.soft(countOf(logoCors), 'which is off in prod').toBe('var.environment=="prod"?0:1');
    expect.soft(originsOf(logoCors), 'and the same origins').toEqual(originsOf(docCors));
    expect.soft(/allowed_methods\s*=\s*\[\s*"PUT"\s*\]/.test(logoCors), 'PUT only').toBe(true);
    expect.soft(/aws_s3_bucket\.logo_waiting\.(id|bucket)/.test(logoCors), 'on the waiting place').toBe(true);
    expect.soft(all.filter((b) => b.labels[0] === 'aws_s3_bucket_cors_configuration' && /aws_s3_bucket\.company_logos\./.test(b.body)).length, 'no CORS on the pictures store').toBe(0);
    // The pictures store's policy: only GetObject on logos/* for this distribution.
    const pol = Object.entries(iam.owners).filter(([k, v]) => /aws_s3_bucket_policy\./.test(k) && ((v as any).lines ?? []).some((l: string) => /aws_s3_bucket\.company_logos\.(id|bucket)/.test(l)));
    expect(pol.length, 'one bucket policy on the pictures store').toBe(1);
    expect.soft(((pol[0]![1] as any).lines as string[]).filter((l) => /^(Allow|Deny) /.test(l)).sort(), 'only GetObject on logos/* to CloudFront, for this distribution').toEqual([
      'Allow s3:GetObject ${aws_s3_bucket.company_logos.arn}/logos/* {"StringEquals":{"AWS:SourceArn":"aws_cloudfront_distribution.company_logos.arn"}} principal={"Service":"cloudfront.amazonaws.com"}',
    ]);
    const anyList = Object.values(iam.owners).flatMap((v: any) => v.lines ?? []).filter((l: string) => /^Allow /.test(l) && /company_logos/.test(l) && /s3:(ListBucket|\*)/.test(l));
    expect.soft(anyList, 'no ListBucket on the pictures store for anyone').toEqual([]);
    const docLines = (iam.owners[policyOwners[0]!].lines ?? []).filter((l: string) => /document_uploads|document-ocr|document-uploads/.test(l));
    expect.soft(docLines, 'nothing on the documents store').toEqual([]);
    // The logos distribution.
    const dist = body('aws_cloudfront_distribution', 'company_logos');
    expect.soft(Boolean(dist), 'aws_cloudfront_distribution.company_logos').toBe(true);
    expect.soft(/\bcount\s*=/.test(dist), 'made in every environment').toBe(false);
    expect.soft(/aws_s3_bucket\.company_logos\.bucket_regional_domain_name/.test(dist) && /origin_access_control_id\s*=\s*aws_cloudfront_origin_access_control\.([\w-]+)\.id/.test(dist), 'its origin is the pictures store, through an OAC').toBe(true);
    const oac = /origin_access_control_id\s*=\s*aws_cloudfront_origin_access_control\.([\w-]+)\.id/.exec(dist)?.[1] ?? '';
    expect.soft(oac && oac !== 'web_dev', 'its own OAC').toBeTruthy();
    expect.soft(/viewer_protocol_policy\s*=\s*"(redirect-to-https|https-only)"/.test(dist), 'HTTPS only').toBe(true);
    expect.soft(/allowed_methods\s*=\s*\[\s*"GET"\s*,\s*"HEAD"\s*\]/.test(dist), 'GET and HEAD only').toBe(true);
    expect.soft(/default_root_object/.test(dist), 'no default root object').toBe(false);
    expect.soft(/PriceClass_200/.test(dist), 'PriceClass_200').toBe(true);
    const hdrLabel = /response_headers_policy_id\s*=\s*aws_cloudfront_response_headers_policy\.([\w-]+)\.id/.exec(dist)?.[1] ?? '';
    const hdr = body('aws_cloudfront_response_headers_policy', hdrLabel).replace(/\s+/g, ' ');
    expect.soft(/content_type_options \{ override = true \}/.test(hdr), 'nosniff on every answer').toBe(true);
    expect.soft(/header = "Cache-Control" value = "public, max-age=31536000, immutable"/.test(hdr), 'Cache-Control a year, immutable, to the viewer').toBe(true);
    expect.soft(/custom_error_response/.test(dist), 'no error page turns a missing logo into something else').toBe(false);
    // Routes.
    const integ = all.filter((b) => b.labels[0] === 'aws_apigatewayv2_integration' && b.body.includes(`aws_lambda_function.${fn!.labels[1]}.invoke_arn`));
    expect(integ.length, 'one integration').toBe(1);
    expect.soft(/api_id\s*=\s*aws_apigatewayv2_api\.employees_api\.id/.test(integ[0]!.body), 'on the employees API').toBe(true);
    const routes = all.filter((b) => b.labels[0] === 'aws_apigatewayv2_route' && b.body.includes(`aws_apigatewayv2_integration.${integ[0]!.labels[1]}.id`));
    expect(routes.map((b) => /route_key\s*=\s*"([^"]+)"/.exec(b.body)?.[1]).sort(), 'exactly the three routes').toEqual(['DELETE /v1/admin/company/logo', 'POST /v1/admin/company/logo', 'POST /v1/admin/company/logo/upload-link']);
    for (const r of routes) expect.soft(/api_id\s*=\s*aws_apigatewayv2_api\.employees_api\.id/.test(r.body) && /authorization_type\s*=\s*"JWT"/.test(r.body) && /authorizer_id\s*=\s*aws_apigatewayv2_authorizer\.employees_api_cognito\.id/.test(r.body), `${r.labels[1]}: employees API, Cognito authoriser`).toBe(true);
    const perms = all.filter((b) => b.labels[0] === 'aws_lambda_permission' && b.body.includes(`aws_lambda_function.${fn!.labels[1]}.`));
    expect.soft(perms.map((b) => /source_arn\s*=\s*"([^"]+)"/.exec(b.body)?.[1]), 'one invoke permission, the employees API only').toEqual(['${aws_apigatewayv2_api.employees_api.execution_arn}/*/*']);
    expect.soft(all.filter((b) => /^(aws_lambda_function_url|aws_lambda_event_source_mapping)$/.test(b.labels[0]!) && b.body.includes(fn!.labels[1]!)).length, 'no function URL or event source').toBe(0);
    expect.soft(stripComments(readFileSync(join(REPO, 'infra', 'cloudwatch.tf'), 'utf8')).match(/"\/aws\/lambda\/companyLogo"/g)?.length ?? 0, 'its log group is on the list in cloudwatch.tf, once').toBe(1);
    // The "my company" read gets the logos address, and no new permission (the declaration and the permission check below).
    const gcm = stripComments(all.find((b) => b.labels[0] === 'aws_lambda_function' && /function_name\s*=\s*"getCompanyModules"/.test(b.body))?.body ?? '');
    expect.soft(/LOGO_BASE_URL\s*=\s*"https:\/\/\$\{aws_cloudfront_distribution\.company_logos\.domain_name\}"/.test(gcm), 'getCompanyModules has LOGO_BASE_URL').toBe(true);
    // OpenAPI and the walk rows.
    const api = yamlLoad(readFileSync(join(REPO, 'api', 'openapi.yaml'), 'utf8')) as any;
    for (const [p, m] of [['/v1/admin/company/logo/upload-link', 'post'], ['/v1/admin/company/logo', 'post'], ['/v1/admin/company/logo', 'delete']] as const) {
      expect.soft([api?.paths?.[p]?.[m]?.['x-tenant'], api?.paths?.[p]?.[m]?.['x-roles']], `OpenAPI ${m.toUpperCase()} ${p}: company from the sign-in, Administrators`).toEqual(['token', ['admin']]);
    }
    expect.soft(Object.keys(api?.paths?.['/v1/admin/company/logo'] ?? {}).filter((k) => ['get', 'put', 'post', 'patch', 'delete'].includes(k)).sort(), 'no other method on /v1/admin/company/logo').toEqual(['delete', 'post']);
    const walk = JSON.parse(readFileSync(join(REPO, 'scripts', 'tenancy', 'ten-04-rows.json'), 'utf8'));
    const lk = walk['POST /v1/admin/company/logo/upload-link'];
    expect.soft([lk?.kind, lk?.body?.tenant_id], 'walk row: the link, a create naming company A').toEqual(['create', '$A']);
    expect.soft(['create', 'byId'].includes(walk['POST /v1/admin/company/logo']?.kind), 'walk row: the save').toBe(true);
    expect.soft([walk['DELETE /v1/admin/company/logo']?.kind, walk['DELETE /v1/admin/company/logo']?.read?.op], 'walk row: the delete, read back with "my company"').toEqual(['create', 'GET /v1/company']);
    // No backend: every import of companyLogo through lambda/, no fake loaded: only @aws-sdk/*, node:* and its own package.json; a lock file.
    const pkg = JSON.parse(readFileSync(join(FOLDER, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> };
    const deps = pkg.dependencies ?? {};
    expect.soft(Object.keys(deps).sort(), 'package.json lists exactly pngjs and jpeg-js').toEqual(['jpeg-js', 'pngjs']);
    expect.soft(Object.values(deps).every((v) => /^\d+\.\d+\.\d+$/.test(v)), `at pinned versions (${JSON.stringify(deps)})`).toBe(true);
    expect(existsSync(join(FOLDER, 'package-lock.json')), 'lambda/companyLogo has a package-lock.json').toBe(true);
    const lock = JSON.parse(readFileSync(join(FOLDER, 'package-lock.json'), 'utf8'));
    for (const [n, v] of Object.entries(deps)) expect.soft(lock?.packages?.[`node_modules/${n}`]?.version, `the lock file holds ${n} ${v}`).toBe(v);
    const seen = new Set<string>();
    const bare = new Map<string, string[]>();
    const follow = (file: string): void => {
      if (seen.has(file)) return;
      seen.add(file);
      const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      for (const m of src.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"]([^'"]+)['"]/g)) {
        const spec = m[1]!;
        if (spec.startsWith('.')) {
          let p = resolve(dirname(file), spec);
          if (!existsSync(p) && existsSync(`${p}.mjs`)) p = `${p}.mjs`;
          if (!existsSync(p) && existsSync(`${p}.js`)) p = `${p}.js`;
          expect.soft(existsSync(p), `${relative(REPO, file)} imports ${spec}, which exists`).toBe(true);
          expect.soft(p.startsWith(join(REPO, 'lambda') + '/'), `${relative(REPO, file)} imports only inside lambda/`).toBe(true);
          if (existsSync(p)) follow(p);
        } else bare.set(spec, [...(bare.get(spec) ?? []), relative(REPO, file)]);
      }
    };
    follow(join(FOLDER, 'index.mjs'));
    const name = (b: string) => b.split('/').slice(0, b.startsWith('@') ? 2 : 1).join('/');
    const notShipped = [...bare.keys()].filter((b) => !b.startsWith('node:') && !b.startsWith('@aws-sdk/') && !(name(b) in deps));
    expect(notShipped, `packages companyLogo would load but does not ship (files read: ${[...seen].map((f) => relative(REPO, f)).join(', ')})`).toEqual([]);
    const picFile = [...seen].find((f) => f.endsWith(join('lambda', 'shared', 'logo-picture.mjs')));
    expect.soft(Boolean(picFile), 'the picture check is lambda/shared/logo-picture.mjs').toBe(true);
    const picImports = [...bare.entries()].filter(([, files]) => files.includes('lambda/shared/logo-picture.mjs')).map(([b]) => b);
    expect.soft(picImports.filter((b) => !b.startsWith('node:') && !['pngjs', 'jpeg-js'].includes(name(b))), 'logo-picture.mjs imports only pngjs, jpeg-js and node:*').toEqual([]);
    for (const f of [join(FOLDER, 'index.mjs'), join(REPO, 'lambda', 'shared', 'logo-picture.mjs')]) {
      if (existsSync(f)) expect.soft(/\bmodules\b/i.test(readFileSync(f, 'utf8')), `the word "modules" is not in ${relative(REPO, f)}`).toBe(false);
    }
    const b = bundle();
    expect.soft(b.built && ['node_modules/pngjs/package.json', 'node_modules/jpeg-js/package.json', 'shared/logo-picture.mjs', 'index.mjs'].every((e) => b.entries.includes(e)), `the built package ships pngjs, jpeg-js and the shared file (${b.log})`).toBe(true);
    // API CORS unchanged, the declaration matches, the permission check passes (on the pull request that brings the card in).
    const base = baseCommit();
    if (landedAt(base, 'nh-393.spec.ts') && existsSync(join(FOLDER, 'index.mjs')) && gitOk(base, 'lambda/companyLogo/index.mjs')) return;
    const cors = (text: string) => { const m = /resource\s+"aws_apigatewayv2_api"\s+"employees_api"\s*\{[\s\S]*?cors_configuration\s*\{([\s\S]*?)\n\s*\}/.exec(stripComments(text)); return m?.[1]?.replace(/\s+/g, ' ').trim() ?? ''; };
    const apigwNow = readFileSync(join(REPO, 'infra', 'apigateway.tf'), 'utf8');
    expect.soft(cors(apigwNow), 'the employees API\'s CORS block is found').not.toBe('');
    expect.soft(cors(apigwNow), 'API CORS unchanged').toBe(cors(git('show', `${base}:infra/apigateway.tf`)));
    const declared = JSON.parse(readFileSync(join(__dirname, 'allow', 'nh-393.json'), 'utf8')) as { card: string };
    expect(declared.card, 'the declaration is the card\'s').toBe('nh-393');
    const pins = execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'check', '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    expect(pins, 'every guarded change is declared exactly').toMatch(/ok: every guarded change is declared exactly/);
    let check = { status: 0, out: '' };
    try { check.out = execFileSync('python3', [join(REPO, 'scripts', 'ci', 'check-permissions.py'), '--mode', 'enforce', '--base-ref', base], { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }); } catch (e) {
      const err = e as { status?: number; stdout?: string; stderr?: string };
      check = { status: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
    }
    expect(check.status, `scripts/ci/check-permissions.py --mode enforce passes:\n${check.out.slice(-1200)}`).toBe(0);
  });

  test('AC-A12 Shape of the answers: every answer of the three routes (200, 400, 403, 404, 409, 500) carries Cache-Control private, no-store; the link answers exactly url, uploadId, expiresIn, headers; the save exactly logo { header, large }; the delete exactly { logo: null }', () => {
    once(); T(5);
    const start = withOld();
    const u = upload(picture('small-120x40.png'), { world: start });
    const runs: Array<[string, Run]> = [
      ['link 200', u.link], ['save 200', u.save],
      ['link 400', link({ contentType: 'image/gif', fileSize: 1 })],
      ['link 403', link({ contentType: 'image/png', fileSize: 1 }, { claims: claims('hrA') })],
      ['save 400', save({ uploadId: 'NOT-A-UUID' })],
      ['save 404', save({ uploadId: UP }, {}, { world: start })],
      ['save 403', save({ uploadId: UP }, { claims: claims('hrA') })],
      ['save 409', save({ uploadId: UP }, {}, { world: waiting(start, A, UP, picture('small-120x40.png')), extra: { raceBeforeWrite: { table: TENANTS, match: { pk: s(`TENANT#${A}`), sk: s('PROFILE') }, replace: fullA({ logo_id: s(OTHER) }) } } })],
      ['save 500', save({ uploadId: UP }, {}, { world: waiting(start, A, UP, picture('small-120x40.png')), fail: { service: 'dynamodb', ops: ['TransactWriteItems'], message: 'x' } })],
      ['remove 200', remove({}, { world: after(u.save) })],
      ['remove 403', remove({ claims: claims('hrA') })],
      ['remove 404', remove({}, { world: world({ cardA: card('ten_cccccccccccccccccccccccccc', 'Other') }) })],
    ];
    for (const [what, r] of runs) {
      const cc = Object.entries(r.response?.headers ?? {}).find(([k]) => k.toLowerCase() === 'cache-control')?.[1];
      expect.soft(cc, `${what}: Cache-Control (${say(r)})`).toBe('private, no-store');
    }
    expect.soft(Object.keys(u.link.body ?? {}).sort(), 'the link answer').toEqual(['expiresIn', 'headers', 'uploadId', 'url']);
    expect.soft(Object.keys(u.link.body?.headers ?? {}), 'its headers').toEqual(['Content-Type']);
    expect.soft(Object.keys(u.save.body ?? {}), 'the save answer').toEqual(['logo']);
    expect.soft(Object.keys(u.save.body?.logo ?? {}).sort(), 'logo { header, large }').toEqual(['header', 'large']);
    expect.soft(runs.find(([w]) => w === 'remove 200')![1].body, 'the delete answer').toEqual({ logo: null });
    expect.soft(runs.find(([w]) => w === 'save 400')![1].body, 'an uploadId that is not a lower-case UUID').toEqual({ error: 'BAD_VALUE', field: 'uploadId' });
    const upper = save({ uploadId: UP.toUpperCase() }, {}, { world: waiting(start, A, UP.toUpperCase(), picture('small-120x40.png')) });
    expect.soft([upper.status, upper.body], 'an upper-case UUID is refused').toEqual([400, { error: 'BAD_VALUE', field: 'uploadId' }]);
    expect.soft(ops(upper), 'with no AWS call').toEqual([]);
    const traversal = save({ uploadId: `../${B}/${UP}` });
    expect.soft([traversal.status, traversal.body], 'a path in uploadId is refused').toEqual([400, { error: 'BAD_VALUE', field: 'uploadId' }]);
    expect.soft(runs.find(([w]) => w === 'remove 404')![1].body, 'no card: 404 Not found').toEqual({ error: 'Not found' });
  });
});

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

// ---------------------------------------------------------------- AC-A13 On pepla-dev (judged after merge)

test('AC-A13 @pepla-dev The real chain on company C: tf-b gets a link, the browser on the dev address PUTs a small PNG with the signed headers, the save is 200; the large address opens as a PNG with nosniff; "my company" answers the same logo; the logos address lists nothing; hr-c gets 403 on all three; DELETE ends with no logo', async ({ page, signIn }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: the other criteria hold the rest before merge.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once per dev run, at desktop.');
  test.setTimeout(8 * 60_000);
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
  const send = async (method: 'GET' | 'POST' | 'DELETE', path: string, t: string, data?: unknown) => {
    const r = await page.request.fetch(`${api}${path}`, { method, headers: { Authorization: `Bearer ${t}`, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(data === undefined ? {} : { data }) });
    const text = await r.text().catch(() => '');
    let body: any = null; try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status(), body, text };
  };
  const t = await tokenOf(tfB);
  const png = picture('small-120x40.png');
  try {
    const l = await send('POST', '/v1/admin/company/logo/upload-link', t, { contentType: 'image/png', fileSize: png.length });
    expect(l.status, `the link (${l.text.slice(0, 300)})`).toBe(200);
    // The PUT from the dev web address in the real browser page proves the waiting place's CORS.
    // A run a merge starts by itself serves the app on 127.0.0.1 (child lock nh-393.3): there the PUT goes from a second tab
    // opened on the dev web address, so this tab keeps its sign-in.
    const from = page.url().startsWith('https://') ? page : await page.context().newPage();
    if (from !== page) await from.goto(execFileSync('bash', [join(REPO, 'scripts', 'ci', 'dev-web-address.sh')], { encoding: 'utf8' }).trim());
    expect(from.url(), 'the page is on the dev web address').toMatch(/^https:\/\//);
    const put = await from.evaluate(async ({ url, headers, bytes }) => {
      try { const r = await fetch(url, { method: 'PUT', headers, body: new Uint8Array(bytes) }); return { status: r.status, error: '' }; } catch (e) { return { status: 0, error: String(e) }; }
    }, { url: l.body.url as string, headers: l.body.headers as Record<string, string>, bytes: [...png] });
    expect(put.status, `the browser's PUT into the waiting place (${put.error})`).toBe(200);
    const saved = await send('POST', '/v1/admin/company/logo', t, { uploadId: l.body.uploadId });
    expect(saved.status, `the save (${saved.text.slice(0, 300)})`).toBe(200);
    const large = String(saved.body?.logo?.large ?? '');
    const m = /^(https:\/\/[^/]+)\/logos\/(ten_[0-9a-z]{26})\/([0-9a-f]{32})\/large\.png$/.exec(large);
    expect(m, `the large address (${large})`).toBeTruthy();
    const [, base, companyC] = m!;
    const opened = await page.request.get(large);
    expect.soft(opened.status(), 'the large address opens').toBe(200);
    expect.soft(opened.headers()['content-type'], 'as image/png').toBe('image/png');
    expect.soft(opened.headers()['x-content-type-options'], 'with nosniff').toBe('nosniff');
    expect.soft(isPng(Buffer.from(await opened.body())), 'and the bytes are a PNG').toBe(true);
    const mine = await send('GET', '/v1/company', t);
    expect.soft(mine.body?.logo, '"my company" answers the same logo').toEqual(saved.body?.logo);
    for (const path of ['/logos/', `/logos/${companyC}/`]) {
      const r = await page.request.get(`${base}${path}`);
      const text = await r.text().catch(() => '');
      expect.soft([403, 404].includes(r.status()), `${path} answers 403 or 404 (${r.status()})`).toBe(true);
      expect.soft(/ListBucketResult|<Key>/.test(text), `${path} lists no files`).toBe(false);
    }
    const h = await tokenOf(hrC);
    const refused = [
      await send('POST', '/v1/admin/company/logo/upload-link', h, { contentType: 'image/png', fileSize: 10 }),
      await send('POST', '/v1/admin/company/logo', h, { uploadId: l.body.uploadId }),
      await send('DELETE', '/v1/admin/company/logo', h),
    ].map((r) => r.status);
    expect.soft(refused, 'hr-c gets 403 on all three').toEqual([403, 403, 403]);
    const again = await tokenOf(tfB);
    const del = await send('DELETE', '/v1/admin/company/logo', again);
    expect.soft([del.status, del.body], 'DELETE').toEqual([200, { logo: null }]);
    const end = await send('GET', '/v1/company', again);
    expect.soft(end.status, '"my company" after').toBe(200);
    expect.soft('logo' in (end.body ?? {}), 'company C ends with no logo').toBe(false);
  } finally {
    // Company C always ends with no logo, also when a step above failed.
    const last = await tokenOf(tfB).catch(() => '');
    if (last) await send('DELETE', '/v1/admin/company/logo', last).catch(() => undefined);
  }
});
