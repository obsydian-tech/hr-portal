import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';

/**
 * NH-463: PDFs made byte by byte. `policy` is an ordinary leave policy (every name and line is invented): an outline, pages of words and a font,
 * written either with a plain table (`packed: false`) or as newer programs write it, with its objects in a packed block and a packed table. A case
 * adds or changes one thing; everything else, the places of the objects included, stays right. Data only: the rules live in nh-463-check.spec.ts.
 */
export const L = (s: string) => Buffer.from(s, 'latin1');
export const KB = 1024;
export const MB = 1024 * 1024;

/** Bytes that look random but are the same on every run. */
export function noise(n: number, seed = 463): Buffer {
  const b = Buffer.alloc(n);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < n; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; b[i] = x & 255; }
  return b;
}

/** An object: plain text, a stream (`dict` without its /Length), or bytes exactly as given (`at`: where object n starts in them, for the table). */
export type Obj = { n: number; text: string } | { n: number; dict: string; data: Buffer; word?: string } | { n: number; raw: string | Buffer; at?: number };
export type Block = { n: number; objs: { n: number; text: string }[]; dict?: (d: string) => string; pack?: (plain: Buffer) => Buffer };

const withLength = (dict: string, n: number) => (/\/Length(?![A-Za-z0-9])/.test(dict) ? dict : dict.replace(/>>\s*$/, `/Length ${n}>>`));

/** One PDF. With blocks, the table is a packed one; `later` is a second edit of the file, added after the first ending, with its own table. */
export function pdf(o: { objs: Obj[]; blocks?: Block[]; trailer?: string; later?: Obj[]; tail?: string; head?: string }): Buffer {
  const parts: Buffer[] = []; let at = 0;
  const put = (b: Buffer | string) => { const x = typeof b === 'string' ? L(b) : b; parts.push(x); at += x.length; };
  type Place = [kind: number, a: number, b: number];
  let where = new Map<number, Place>();
  const write = (x: Obj) => {
    if ('raw' in x) { where.set(x.n, [1, at + (x.at ?? 0), 0]); put(x.raw); return; }
    where.set(x.n, [1, at, 0]);
    if ('data' in x) { put(`${x.n} 0 obj\n${withLength(x.dict, x.data.length)}${x.word ?? '\nstream\n'}`); put(x.data); put('\nendstream\nendobj\n'); } else put(`${x.n} 0 obj\n${x.text}\nendobj\n`);
  };
  put(o.head ?? '%PDF-1.7\n%\xe2\xe3\xcf\xd3\n');
  o.objs.forEach(write);
  for (const s of o.blocks ?? []) {
    let body = ''; const pairs: string[] = [];
    for (const x of s.objs) { pairs.push(`${x.n} ${body.length}`); body += `${x.text}\n`; }
    const head = `${pairs.join(' ')}\n`;
    const plain = L(head + body);
    const data = s.pack ? s.pack(plain) : deflateSync(plain);
    s.objs.forEach((x, i) => where.set(x.n, [2, s.n, i]));
    const dict = `<</Type/ObjStm/N ${s.objs.length}/First ${head.length}/Filter/FlateDecode>>`;
    write({ n: s.n, dict: s.dict ? s.dict(dict) : dict, data });
  }
  const size = () => Math.max(...where.keys()) + 1;
  const table = (prev?: number) => {
    let t = 'xref\n0 1\n0000000000 65535 f \n';
    for (const [n, p] of [...where].sort((a, b) => a[0] - b[0])) t += `${n} 1\n${String(p[1]).padStart(10, '0')} 00000 n \n`;
    const x = at;
    put(`${t}trailer\n<</Size ${Math.max(size(), 1000)}/Root 1 0 R${prev === undefined ? '' : `/Prev ${prev}`}${o.trailer ?? ''}>>\nstartxref\n${x}\n%%EOF\n`);
    return x;
  };
  let first: number;
  if (o.blocks?.length) {
    const n = size(); first = at;
    where.set(n, [1, at, 0]);
    const rows = Buffer.alloc((n + 1) * 7);
    for (let i = 0; i <= n; i++) { const [k, a, b] = i === 0 ? [0, 0, 65535] : where.get(i) ?? [0, 0, 0]; rows.writeUInt8(k, i * 7); rows.writeUInt32BE(a, i * 7 + 1); rows.writeUInt16BE(b, i * 7 + 5); }
    // As most programs write it: each row as the difference to the one above. This predictor is on the table, never on a packed block.
    const up = Buffer.alloc((n + 1) * 8);
    for (let i = 0; i <= n; i++) { up[i * 8] = 2; for (let k = 0; k < 7; k++) up[i * 8 + 1 + k] = (rows[i * 7 + k]! - (i ? rows[(i - 1) * 7 + k]! : 0)) & 255; }
    write({ n, dict: `<</Type/XRef/Size ${n + 1}/W[1 4 2]/Root 1 0 R${o.trailer ?? ''}/Filter/FlateDecode/DecodeParms<</Predictor 12/Columns 7>>>>`, data: deflateSync(up) });
    put(`startxref\n${first}\n%%EOF\n`);
  } else first = table();
  if (o.later) { where = new Map(); o.later.forEach(write); table(first); }
  put(o.tail ?? '');
  return Buffer.concat(parts);
}

export const paren = (s: string) => `(${s.replace(/[\\()]/g, '\\$&')})`;
/** The drawing of one page: its lines, one under another. */
export const drawn = (lines: string[]) => `BT /F1 11 Tf 14 TL 60 780 Td ${lines.map((l) => `${paren(l)} Tj T*`).join(' ')} ET`;
export const LEAVE = ['Leave policy of Marigold Bakery', 'Everyone who works here gets twenty one days of leave a year.', 'Ask your manager at least two weeks before the first day.'];
export const SICK = ['Sick leave', 'Send a note from the clinic when you are away for more than two days.', 'Call the shop before seven in the morning.'];

export type Policy = {
  pages?: string[][]; packed?: boolean; /** Page drawings squeezed (default) or as they are. */ squeezed?: boolean;
  catalog?: string; page?: string; objs?: Obj[]; blocks?: Block[]; /** More objects for the main packed block. */ inBlock?: { n: number; text: string }[];
  main?: Pick<Block, 'dict' | 'pack'>; trailer?: string; later?: Obj[]; tail?: string; head?: string; info?: string;
};
/** The policy. Objects 1 to 4 are its own, pages start at 10; 900 and up are free for a case. */
export function policy(o: Policy = {}): Buffer {
  const pages = o.pages ?? [LEAVE, SICK];
  const text: { n: number; text: string }[] = [
    { n: 1, text: `<</Type/Catalog/Pages 2 0 R/Lang(en-ZA)${o.catalog ?? ''}>>` },
    { n: 2, text: `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_p, i) => `${10 + i * 2} 0 R`).join(' ')}]>>` },
    { n: 3, text: '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>' },
    { n: 4, text: `<</Producer(Invented Writer 2)/Title(${o.info ?? 'Leave policy'})>>` },
    ...pages.map((_p, i) => ({ n: 10 + i * 2, text: `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>>>/Contents ${11 + i * 2} 0 R${i ? '' : o.page ?? ''}>>` })),
  ];
  const drawings: Obj[] = pages.map((p, i) => (o.squeezed === false ? { n: 11 + i * 2, dict: '<<>>', data: L(drawn(p)) } : { n: 11 + i * 2, dict: '<</Filter/FlateDecode>>', data: deflateSync(L(drawn(p))) }));
  const trailer = `/Info 4 0 R${o.trailer ?? ''}`;
  if (!o.packed) return pdf({ objs: [...text, ...drawings, ...(o.objs ?? [])], trailer, later: o.later, tail: o.tail, head: o.head, blocks: o.blocks });
  return pdf({ objs: [...drawings, ...(o.objs ?? [])], blocks: [{ n: 800, objs: [...text, ...(o.inBlock ?? [])], ...o.main }, ...(o.blocks ?? [])], trailer, later: o.later, tail: o.tail, head: o.head });
}

// ================================================================================================ locked files

const md5 = (...b: Buffer[]) => createHash('md5').update(Buffer.concat(b)).digest();
function rc4(key: Buffer, data: Buffer): Buffer {
  const S = [...Array(256).keys()]; let j = 0;
  for (let i = 0; i < 256; i++) { j = (j + S[i]! + key[i % key.length]!) & 255; [S[i], S[j]] = [S[j]!, S[i]!]; }
  const out = Buffer.alloc(data.length); let i = 0; j = 0;
  for (let k = 0; k < data.length; k++) { i = (i + 1) & 255; j = (j + S[i]!) & 255; [S[i], S[j]] = [S[j]!, S[i]!]; out[k] = data[k]! ^ S[(S[i]! + S[j]!) & 255]!; }
  return out;
}
/** A really locked file (the 40 bit way). `open`: the password to open it; '' opens for everyone and is locked against printing only. */
export function locked(open: string, packed = false): Buffer {
  const PAD = Buffer.from('28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A', 'hex');
  const padded = (p: string) => Buffer.concat([L(p), PAD]).subarray(0, 32);
  const O = rc4(md5(padded('owner-word')).subarray(0, 5), padded(open));
  const P = Buffer.alloc(4); P.writeInt32LE(-64); const ID = Buffer.alloc(16, 0x11);
  const key = md5(padded(open), O, P, ID).subarray(0, 5);
  const seal = (n: number, b: Buffer) => rc4(md5(key, Buffer.from([n & 255, n >> 8, 0, 0, 0])).subarray(0, 10), b);
  const hex = (b: Buffer) => `<${b.toString('hex')}>`;
  const trailer = `/ID[${hex(ID)}${hex(ID)}]/Encrypt 900 0 R`;
  const lock: Obj = { n: 900, text: `<</Filter/Standard/V 1/R 2/O ${hex(O)}/U ${hex(rc4(key, PAD))}/P -64>>` };
  const page: Obj = { n: 11, dict: '<<>>', data: seal(11, L(drawn(LEAVE))) };
  const own = [
    { n: 1, text: '<</Type/Catalog/Pages 2 0 R>>' }, { n: 2, text: '<</Type/Pages/Count 1/Kids[10 0 R]>>' }, { n: 3, text: '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>' },
    { n: 10, text: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>>>/Contents 11 0 R>>' },
  ];
  // In the packed one the block is locked too, so its bytes cannot be unpacked by someone who does not look for the lock first.
  return packed ? pdf({ objs: [page, lock], blocks: [{ n: 800, objs: own, pack: (b) => seal(800, deflateSync(b)) }], trailer }) : pdf({ objs: [...own, page, lock], trailer });
}
