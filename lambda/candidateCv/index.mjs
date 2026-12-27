/**
 * NH-321 step A candidateCv: one CV per candidate in the upload bucket under
 * recruitment/<tenant>/candidates/<id>/cv/<ULID>. Recruiters add, replace and remove it; Recruiters and the role's named hiring
 * manager read and open it. The company comes from the sign-in only. Logs hold company, route and outcome only.
 */
import { randomBytes } from 'node:crypto';
import { inflateRawSync, inflateSync } from 'node:zlib';
import { DynamoDBClient, GetItemCommand, PutItemCommand, DeleteItemCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectVersionsCommand, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { json } from '../shared/hr-group.mjs';
import { ownsRow, requireTenant, stampTenant } from '../shared/tenant.mjs';
import { requireModule } from '../shared/modules.mjs';
import { refuseWhilePaused } from '../shared/paused.mjs';
import { isRecruiter, isManager, callerId, hiringManagerOf } from '../shared/recruitment-access.mjs';
import { recordView } from '../shared/recruitment-audit.mjs';

const db = new DynamoDBClient({});
const s3 = new S3Client({});
const STATE = () => process.env.STATE_TABLE_NAME ?? 'talent-flow-state';
// Named plainly on purpose: the permission check reads the transaction's table from this constant (one judged line for PutItem and ConditionCheckItem).
const STATE_NAME = process.env.STATE_TABLE_NAME ?? 'talent-flow-state';
const ROLES = () => process.env.ROLES_TABLE_NAME ?? 'talent-flow-roles';
const BUCKET = () => process.env.UPLOAD_BUCKET ?? 'document-ocr-verification-uploads';
const PDF = 'application/pdf';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const TYPES = [PDF, DOCX];
const MAX = 5 * 1024 * 1024;
const TAIL = 64 * 1024;
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const NOT_ALLOWED = ['tenant_id', 'tenantId', 'candidate_id', 'role_id'];

const notFound = () => json(404, { error: 'Not found' });
const forbidden = () => json(403, { error: 'Forbidden' });
const bad = (code, extra = {}) => json(400, { error: 'Bad request', code, ...extra });
const noStore = (r) => ({ ...r, headers: { ...(r.headers ?? {}), 'Cache-Control': 'no-store' } });

function ulid() {
  const A = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let t = Date.now(); let time = '';
  for (let i = 0; i < 10; i++) { time = A[t % 32] + time; t = Math.floor(t / 32); }
  const r = randomBytes(16); let rand = '';
  for (let i = 0; i < 16; i++) rand += A[r[i] % 32];
  return time + rand;
}
const prefixOf = (t, id) => `recruitment/${t}/candidates/${id}/cv/`;
const get = async (TableName, Key) => { const r = await db.send(new GetItemCommand({ TableName, Key: marshall(Key), ConsistentRead: true })); return r.Item ? unmarshall(r.Item) : null; };
const log = (tenant, route, outcome) => console.info(JSON.stringify({ message: outcome, tenant_id: tenant ?? '', route }));

function bodyOf(event) {
  let text = event?.body;
  if (text === undefined || text === null || text === '') return {};
  if (event.isBase64Encoded) text = Buffer.from(text, 'base64').toString('utf8');
  try { const v = JSON.parse(text); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; }
}
function checkName(n) { return typeof n === 'string' && n.length >= 1 && n.length <= 200 && /\.(pdf|docx)$/i.test(n); }
/** NH-442: the name's ending goes with the type (.pdf with PDF, .docx with Word), in any case. */
const nameFits = (n, type) => (type === PDF ? /\.pdf$/i : /\.docx$/i).test(n);

async function versionsUnder(prefix) {
  const out = [];
  let KeyMarker; let VersionIdMarker;
  do {
    const r = await s3.send(new ListObjectVersionsCommand({ Bucket: BUCKET(), Prefix: prefix, KeyMarker, VersionIdMarker }));
    for (const v of [...(r.Versions ?? []), ...(r.DeleteMarkers ?? [])]) if (v.Key.startsWith(prefix)) out.push({ Key: v.Key, VersionId: v.VersionId });
    KeyMarker = r.IsTruncated ? r.NextKeyMarker : undefined; VersionIdMarker = r.IsTruncated ? r.NextVersionIdMarker : undefined;
  } while (KeyMarker);
  return out;
}
async function deleteAll(objects) {
  for (let i = 0; i < objects.length; i += 1000) {
    const d = await s3.send(new DeleteObjectsCommand({ Bucket: BUCKET(), Delete: { Objects: objects.slice(i, i + 1000), Quiet: true } }));
    if (d?.Errors?.length) throw new Error('S3 delete failed');
  }
}
async function deleteKey(t, id, key) {
  try { await deleteAll((await versionsUnder(prefixOf(t, id))).filter((o) => o.Key === key)); } catch { /* swept later */ }
}
/** The one GetObject of this function (byte reads and the open link): one call site, so one permission line. */
const getCommand = (input) => new GetObjectCommand({ Bucket: BUCKET(), ...input });
async function range(key, versionId, Range) {
  const r = await s3.send(getCommand({ Key: key, VersionId: versionId, Range }));
  return Buffer.from(await r.Body.transformToByteArray());
}

const MB = 1024 * 1024;

/** NH-446: the whole checked version in one ranged read (the real bucket and the fake both answer it). */
const wholeOf = (key, versionId, size) => range(key, versionId, `bytes=0-${size - 1}`);

/**
 * NH-446 content check, "refuse risky files" (spec sections 3 and 5). A refusal is a thrown `Refused`; the save turns any throw in here into
 * NOT_A_CV_FILE. The file is read once, from the first byte to the last, with one possible meaning; anything not recognised is refused.
 */
class Refused extends Error {}
const refuse = () => { throw new Refused('refused'); };

// ------------------------------------------------------------------------------------------------ PDF
const isWs = (c) => c === 32 || c === 10 || c === 13 || c === 9;
const WS = /[ \t\r\n]*/y;
/** P11. */
const PDF_REFUSED = /\/(?:JavaScript|JS|Launch|EmbeddedFiles?|RichMedia|XFA|EF|FileAttachment|GoToE|SubmitForm|ImportData|Encrypt)(?![A-Za-z0-9])/;
/** A regular character: not white space, not a delimiter, not NUL or form feed. */
const NAME = /\/([^\0\t\n\f\r ()<>[\]{}/%]*)/y;
const WORD = /[^\0\t\n\f\r ()<>[\]{}/%]+/y;
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
const REF_REST = /[ \t\r\n]+(\d+)[ \t\r\n]+R(?![^\0\t\n\f\r ()<>[\]{}/%])/y;
const HEADER = /([1-9]\d*) 0 obj(?![^\0\t\n\f\r ()<>[\]{}/%])/y;
const MAX_DEPTH = 50;
const at = (re, s, i) => { re.lastIndex = i; return re.exec(s); };
const skipWs = (s, i) => { while (isWs(s.charCodeAt(i))) i++; return i; };

/** P10: words that could make a reader that repairs a file find an object or a table. `obj` with a letter after it is an ordinary word (D-446.16). */
function hidingWords(t) {
  if (t.includes('endobj') || t.includes('xref') || t.includes('/Encrypt') || t.includes('/ObjStm') || t.includes('/XRef')) refuse();
  for (let i = t.indexOf('trailer'); i >= 0; i = t.indexOf('trailer', i + 7)) {
    // White space here also means form feed and NUL, in any mix, as PDF readers count it (D-446.17).
    let j = i + 7;
    while (isWs(t.charCodeAt(j)) || t[j] === '\0' || t[j] === '\f') j++;
    if (t[j] === '<' || t[j] === '%') refuse();
  }
  for (let i = t.indexOf('obj'); i >= 0; i = t.indexOf('obj', i + 3)) {
    if (/[A-Za-z]/.test(t[i + 3] ?? '')) continue;
    let j = i - 1;
    while (j >= 0 && (isWs(t.charCodeAt(j)) || t[j] === '\0' || t[j] === '\f')) j--;
    if (j >= 0 && '0123456789+-.'.includes(t[j])) refuse();
  }
}
/** P4: #xx only for characters that are not letters or digits. */
function nameOf(raw) {
  for (let i = raw.indexOf('#'); i >= 0; i = raw.indexOf('#', i + 3)) {
    const h = raw.slice(i + 1, i + 3);
    if (!/^[0-9A-Fa-f]{2}$/.test(h) || /[A-Za-z0-9]/.test(String.fromCharCode(parseInt(h, 16)))) refuse();
  }
  return raw;
}
/** Section 4, rule 3: the only kinds of dictionary a packed block may hold, Word's accessibility labels. */
const LABELS = new Set(['StructElem', 'OBJR', 'StructTreeRoot']);
/**
 * P3: one value from `i`. Answers { end, t, v }; only a dictionary at the top keeps its entries, and answers its `type` for the caller to
 * judge. Inside a packed block (`packed`) a dictionary with a /Type, at any depth, must be a label.
 */
function readValue(s, i, depth, packed = false) {
  if (depth > MAX_DEPTH) refuse();
  const c = s[i];
  if (c === '/') { const m = at(NAME, s, i); return { end: i + m[0].length, t: 'name', v: nameOf(m[1]) }; }
  if (c === '(') {
    let open = 1; let j = i + 1;
    for (; open > 0; j++) {
      if (j >= s.length) refuse();
      const d = s.charCodeAt(j);
      if (d === 92) j++; else if (d === 40) open++; else if (d === 41) open--;
    }
    hidingWords(s.slice(i + 1, j - 1));
    return { end: j, t: 'text' };
  }
  if (c === '<' && s[i + 1] === '<') {
    const keys = new Map(); let type;
    for (let j = i + 2; ;) {
      j = skipWs(s, j);
      if (s[j] === '>' && s[j + 1] === '>') {
        if (packed) { if (keys.has('Type') && !LABELS.has(type)) refuse(); } else if (depth > 1 && (type === 'ObjStm' || type === 'XRef')) refuse();
        return { end: j + 2, t: 'dict', v: keys, type };
      }
      if (s[j] !== '/') refuse();
      const k = at(NAME, s, j); const key = nameOf(k[1]);
      if (keys.has(key)) refuse();
      const from = skipWs(s, j + k[0].length);
      const v = readValue(s, from, depth + 1, packed);
      if (key === 'Type' && v.t === 'name') type = v.v;
      keys.set(key, depth === 1 ? { t: v.t, v: v.t === 'dict' ? undefined : v.v, raw: s.slice(from, v.end) } : true);
      j = v.end;
    }
  }
  if (c === '<') { const j = s.indexOf('>', i); if (j < 0 || !/^[0-9A-Fa-f \t\r\n]*$/.test(s.slice(i + 1, j))) refuse(); return { end: j + 1, t: 'hex' }; }
  if (c === '[') {
    for (let j = i + 1; ;) {
      j = skipWs(s, j);
      if (s[j] === ']') return { end: j + 1, t: 'list' };
      j = readValue(s, j, depth + 1, packed).end;
    }
  }
  const w = at(WORD, s, i);
  if (!w) refuse();
  const word = w[0]; const end = i + word.length;
  if (word === 'true' || word === 'false' || word === 'null') return { end, t: 'word' };
  if (!NUMBER.test(word)) refuse();
  if (/^\d+$/.test(word)) {
    const r = at(REF_REST, s, end);
    if (r) { if (r[1] !== '0' || (word !== '0' && word[0] === '0')) refuse(); return { end: end + r[0].length, t: 'ref', v: word }; }
  }
  return { end, t: 'number', v: word };
}
const STREAM_KEYS_REFUSED = ['F', 'FFilter', 'FDecodeParms', 'DP', 'First'];
const TRAILER_KEYS = ['Size', 'Root', 'Info', 'ID', 'DocChecksum'];

/**
 * Section 4 (D-446.12): the one exact exception, for the ending Word and Excel give a PDF. A second, empty table and a second trailer follow
 * the first %%EOF, and the accessibility labels are packed into Flate blocks that a packed table lists. Nothing else is ever unpacked.
 */
const SECOND_KEYS = ['Size', 'Root', 'Info', 'ID', 'Prev', 'XRefStm'];
const BLOCK_KEYS = ['Type', 'N', 'First', 'Filter', 'Length'];
const PACKED_TABLE_KEYS = ['Type', 'Size', 'Root', 'Info', 'ID', 'W', 'Length', 'Filter', 'Prev'];
const MAX_UNPACKED = 4 * MB;
/** A dictionary entry that is a plain whole number, written one way. */
const whole = (entry) => { if (entry?.t !== 'number' || !/^(?:0|[1-9]\d{0,9})$/.test(entry.v)) refuse(); return Number(entry.v); };
/** The entry is written the same way in both dictionaries. */
const same = (a, b, keys) => { for (const k of keys) if (a.get(k)?.raw !== b.get(k)?.raw) refuse(); };
/** One Flate stream, unpacked completely: nothing left over, and never more than `max` bytes (zlib works outside the heap). */
function unpack(data, max) {
  const { buffer, engine } = inflateSync(data, { maxOutputLength: Math.max(1, max), info: true });
  if (engine.bytesWritten !== data.length || buffer.length > max) refuse();
  return buffer;
}
const PAIR = /[ \t\r\n]*([1-9]\d{0,9})[ \t\r\n]+(0|[1-9]\d{0,9})(?=[ \t\r\n])/y;
/** Rules 2 and 3: every object in the packed blocks. Answers object number -> [block number, position in the block]. */
function readBlocks(buf, blocks, place) {
  const inside = new Map(); let left = MAX_UNPACKED;
  for (const block of blocks) {
    const count = whole(block.dict.get('N')); const first = whole(block.dict.get('First'));
    const out = unpack(buf.subarray(block.start, block.stop), left);
    left -= out.length;
    const s = out.toString('latin1');
    const offsets = []; let i = 0;
    for (let k = 0; k < count; k++) {
      const m = at(PAIR, s, i);
      if (!m || inside.has(m[1]) || place.has(m[1])) refuse();
      inside.set(m[1], [block.n, k]);
      offsets.push(Number(m[2]));
      i += m[0].length;
    }
    if (skipWs(s, i) !== first) refuse();
    i = first;
    for (const offset of offsets) {
      if (first + offset !== i) refuse();
      const v = readValue(s, i, 1, true);
      if (PDF_REFUSED.test(s.slice(i, v.end))) refuse();
      i = skipWs(s, v.end);
    }
    if (i !== s.length) refuse();
  }
  return inside;
}
/** Rule 4: the packed table says of every object exactly what the check found. */
function checkPackedTable(buf, packedTable, { place, inside, trailer, table }) {
  const { dict } = packedTable;
  for (const k of dict.keys()) if (!PACKED_TABLE_KEYS.includes(k)) refuse();
  same(dict, trailer, ['Root', 'Info', 'ID']);
  if (!/^\[[ \t\r\n]*1[ \t\r\n]+4[ \t\r\n]+2[ \t\r\n]*\]$/.test(dict.get('W')?.raw ?? '')) refuse();
  if (dict.has('Prev') && whole(dict.get('Prev')) !== table) refuse();
  const size = whole(dict.get('Size'));
  if (size > buf.length) refuse();
  const rows = unpack(buf.subarray(packedTable.start, packedTable.stop), size * 7);
  if (rows.length !== size * 7) refuse();
  let ordinary = 0; let packed = 0;
  for (let n = 0; n < size; n++) {
    const kind = rows[n * 7]; const a = rows.readUInt32BE(n * 7 + 1); const b = rows.readUInt16BE(n * 7 + 5); const key = String(n);
    if (kind === 0) {
      if (place.has(key) || inside.has(key)) refuse();
    } else if (kind === 1) {
      if (place.get(key) !== a || b !== 0) refuse();
      if (key !== packedTable.n) ordinary++;
    } else if (kind === 2) {
      const found = inside.get(key);
      if (!found || found[0] !== String(a) || found[1] !== b) refuse();
      packed++;
    } else refuse();
  }
  // Every object has its row; only the packed table may be without one of its own.
  if (ordinary !== place.size - 1 || packed !== inside.size) refuse();
}
/** Rule 1: what stands after the first %%EOF, from `from` to the last byte of the file. */
function checkWordEnding(buf, s, from, { place, blocks, packedTables, trailer, table }) {
  if (packedTables.length !== 1) refuse();
  const [packedTable] = packedTables;
  const second = at(/[ \t\r\n]+(?=xref)/y, s, from);
  if (!second) refuse();
  const secondAt = from + second[0].length;
  const head = at(/xref[ \t]*(?:\r\n|\r|\n)0 0[ \t]*(?:\r\n|\r|\n)[ \t\r\n]*trailer[ \t\r\n]*(?=<<)/y, s, secondAt);
  if (!head) refuse();
  const dict = readValue(s, secondAt + head[0].length, 1);
  if (dict.v.size !== SECOND_KEYS.length || !SECOND_KEYS.every((k) => dict.v.has(k))) refuse();
  same(dict.v, trailer, ['Size', 'Root', 'Info', 'ID']);
  if (whole(dict.v.get('Prev')) !== table || whole(dict.v.get('XRefStm')) !== place.get(packedTable.n)) refuse();
  const last = at(/[ \t\r\n]*startxref[ \t\r\n]+(\d+)[ \t\r\n]+%%EOF[ \t\r\n]*/y, s, dict.end);
  if (!last || Number(last[1]) !== secondAt || dict.end + last[0].length !== s.length) refuse();
  checkPackedTable(buf, packedTable, { place, inside: readBlocks(buf, blocks, place), trailer, table });
}

function checkPdf(buf) {
  const s = buf.toString('latin1');
  // P1
  if (!/^%PDF-1\.[0-7][ \t\r\n]/.test(s.slice(0, 9))) refuse();
  let i = skipWs(s, 8);
  if (s[i] === '%') {
    let j = i + 1;
    while (s.charCodeAt(j) >= 0x80) j++;
    if (j - i - 1 < 1 || j - i - 1 > 16 || (s[j] !== '\r' && s[j] !== '\n')) refuse();
    i = skipWs(s, j);
  }
  // P2 to P7, P10, P11
  const place = new Map(); const numbers = new Map(); const catalogs = new Set(); const lengths = []; const blocks = []; const packedTables = [];
  while (!s.startsWith('xref', i)) {
    const h = at(HEADER, s, i);
    if (!h || place.has(h[1])) refuse();
    const n = h[1]; const from = i;
    place.set(n, i);
    const v = readValue(s, skipWs(s, i + h[0].length), 1);
    i = skipWs(s, v.end);
    if (v.t === 'number') numbers.set(n, v.v);
    if (v.t === 'dict' && v.v.get('Type')?.t === 'name' && v.v.get('Type').v === 'Catalog') catalogs.add(n);
    if (PDF_REFUSED.test(s.slice(from, i))) refuse();
    // P7: a packed block or packed table, allowed only as part of Word's ending (section 4).
    const packed = v.t === 'dict' && (v.type === 'ObjStm' || v.type === 'XRef') ? { n, dict: v.v } : null;
    if (packed && !s.startsWith('stream', i)) refuse();
    if (v.t === 'dict' && s.startsWith('stream', i)) {
      i += 6;
      if (s[i] === '\r') i++;
      if (s[i] !== '\n') refuse();
      const start = i + 1; const end = s.indexOf('endstream', start);
      if (end < 0) refuse();
      const filter = v.v.get('Filter');
      if (filter && !(filter.t === 'name' && (filter.v === 'FlateDecode' || filter.v === 'DCTDecode'))) refuse();
      if (packed) {
        // Its keys are judged by their own list (a block's has /First).
        if (filter?.v !== 'FlateDecode') refuse();
        if (v.type === 'XRef') packedTables.push(packed);
        else { for (const k of v.v.keys()) if (!BLOCK_KEYS.includes(k)) refuse(); blocks.push(packed); }
      } else for (const k of STREAM_KEYS_REFUSED) if (v.v.has(k)) refuse();
      const len = v.v.get('Length');
      if (!len || (len.t !== 'number' && len.t !== 'ref')) refuse();
      lengths.push([start, end, len.t, len.v, packed]);
      hidingWords(s.slice(start, end));
      i = skipWs(s, end + 9);
    }
    if (!s.startsWith('endobj', i)) refuse();
    const next = skipWs(s, i + 6);
    if (next === i + 6) refuse();
    i = next;
  }
  for (const [start, end, t, v, packed] of lengths) {
    const l = t === 'ref' ? numbers.get(v) : v;
    if (l === undefined || !/^\d+$/.test(l)) refuse();
    const stop = start + Number(l);
    if (stop > end || !['', '\n', '\r', '\r\n'].includes(s.slice(stop, Math.min(end, stop + 3)))) refuse();
    if (end - stop > 2) refuse();
    if (packed) Object.assign(packed, { start, stop });
  }
  // P8
  const table = i;
  const head = at(/xref[ \t]*(?:\r\n|\r|\n)0 ([1-9]\d*)[ \t]*(?:\r\n|\r|\n)/y, s, i);
  if (!head) refuse();
  const rows = Number(head[1]);
  i += head[0].length;
  if (i + rows * 20 > s.length) refuse();
  const listed = new Set();
  const ROW = /(\d{10}) \d{5} ([nf])(?: \r| \n|\r\n)/y;
  for (let n = 0; n < rows; n++, i += 20) {
    const r = at(ROW, s, i);
    if (!r) refuse();
    if (r[2] === 'f') continue;
    const to = Number(r[1]);
    if (to === 0) continue;
    const real = place.get(String(n));
    if (real === undefined || to > real || real - to > 3) refuse();
    for (let k = to; k < real; k++) if (!'\r\n '.includes(s[k])) refuse();
    listed.add(String(n));
  }
  // Every object has a row. Only a packed block may lack one, and a file with a block must have Word's ending (below).
  const unlisted = new Set(blocks.map((b) => b.n));
  for (const n of place.keys()) if (!listed.has(n) && !unlisted.has(n)) refuse();
  // P9
  i = skipWs(s, i);
  if (!s.startsWith('trailer', i)) refuse();
  i = skipWs(s, i + 7);
  const t = readValue(s, i, 1);
  if (t.t !== 'dict' || PDF_REFUSED.test(s.slice(i, t.end))) refuse();
  for (const k of t.v.keys()) if (!TRAILER_KEYS.includes(k)) refuse();
  const root = t.v.get('Root');
  if (!root || root.t !== 'ref' || !catalogs.has(root.v)) refuse();
  const last = at(/[ \t\r\n]*startxref[ \t\r\n]+(\d+)[ \t\r\n]+%%EOF/y, s, t.end);
  if (!last || Number(last[1]) !== table) refuse();
  const rest = t.end + last[0].length;
  if (at(WS, s, rest)[0].length === s.length - rest) { if (blocks.length || packedTables.length) refuse(); return; }
  checkWordEnding(buf, s, rest, { place, blocks, packedTables, trailer: t.v, table });
}

// ------------------------------------------------------------------------------------------------ Word
const MB16 = 16 * 1024 * 1024;
const OD = 'application/vnd.openxmlformats-officedocument.';
const OP = 'application/vnd.openxmlformats-package.';
const WML = `${OD}wordprocessingml.`;
const PICTURES = { png: 'image/png', jpeg: 'image/jpeg', jpg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff', emf: 'image/x-emf', wmf: 'image/x-wmf' };
const FONTS = { odttf: `${OD}obfuscatedFont`, ttf: 'application/x-font-ttf' };
const RELS = `${OP}relationships+xml`;
const ext = (n) => n.slice(n.lastIndexOf('.') + 1);
/** W-b and W-c: each allowed part name, and its one type. */
const PARTS = [
  [/^(?:_rels\/\.rels|word\/_rels\/(?:document|header\d{1,3}|footer\d{1,3}|footnotes|endnotes|comments|fontTable|numbering)\.xml\.rels|customXml\/_rels\/item\d{1,3}\.xml\.rels)$/, () => RELS],
  [/^docProps\/core\.xml$/, () => `${OP}core-properties+xml`],
  [/^docProps\/app\.xml$/, () => `${OD}extended-properties+xml`],
  [/^docProps\/custom\.xml$/, () => `${OD}custom-properties+xml`],
  [/^docProps\/thumbnail\.(?:jpeg|jpg|png|emf|wmf)$/, (n) => PICTURES[ext(n)]],
  [/^word\/document\.xml$/, () => `${WML}document.main+xml`],
  [/^word\/(?:styles|settings|webSettings|fontTable|numbering|footnotes|endnotes|comments|commentsExtended|commentsIds|commentsExtensible|people)\.xml$/, (n) => `${WML}${n.slice(5, -4)}+xml`],
  [/^word\/stylesWithEffects\.xml$/, () => 'application/vnd.ms-word.stylesWithEffects+xml'],
  [/^word\/header\d{1,3}\.xml$/, () => `${WML}header+xml`],
  [/^word\/footer\d{1,3}\.xml$/, () => `${WML}footer+xml`],
  [/^word\/theme\/theme\d{1,3}\.xml$/, () => `${OD}theme+xml`],
  [/^word\/media\/image\d{1,3}\.(?:png|jpeg|jpg|gif|bmp|tif|tiff)$/, (n) => PICTURES[ext(n)]],
  [/^word\/fonts\/[A-Za-z0-9_-]+\.(?:odttf|ttf)$/, (n) => FONTS[ext(n)]],
  [/^word\/printerSettings\/printerSettings\d{1,3}\.bin$/, () => `${WML}printerSettings`],
  [/^customXml\/item\d{1,3}\.xml$/, () => 'application/xml'],
  [/^customXml\/itemProps\d{1,3}\.xml$/, () => `${OD}customXmlProperties+xml`],
];
const typeOf = (n) => PARTS.find(([re]) => re.test(n))?.[1](n);
const DEFAULTS = { xml: 'application/xml', rels: RELS, bin: `${WML}printerSettings`, ...FONTS, ...PICTURES };
/** W-d: each link type, and the parts it may name. */
const own = (n) => new RegExp(`^word/${n}\\.xml$`);
const LINKS = {
  officeDocument: own('document'), 'core-properties': /^docProps\/core\.xml$/, 'extended-properties': /^docProps\/app\.xml$/, extendedProperties: /^docProps\/app\.xml$/,
  'custom-properties': /^docProps\/custom\.xml$/, thumbnail: /^docProps\/thumbnail\./, styles: own('styles'), stylesWithEffects: own('stylesWithEffects'), settings: own('settings'),
  webSettings: own('webSettings'), fontTable: own('fontTable'), numbering: own('numbering'), footnotes: own('footnotes'), endnotes: own('endnotes'), comments: own('comments'),
  commentsExtended: own('commentsExtended'), commentsIds: own('commentsIds'), commentsExtensible: own('commentsExtensible'), people: own('people'),
  header: own('header\\d{1,3}'), footer: own('footer\\d{1,3}'), theme: /^word\/theme\/theme\d{1,3}\.xml$/, image: /^word\/media\//, font: /^word\/fonts\//,
  printerSettings: /^word\/printerSettings\//, customXml: /^customXml\/item\d{1,3}\.xml$/, customXmlProps: /^customXml\/itemProps\d{1,3}\.xml$/,
};
const WORD_NS = ['http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'http://purl.oclc.org/ooxml/wordprocessingml/main'];
const REFUSED_TAGS = new Set(['delInstrText', 'ffData', 'altChunk', 'subDoc', 'object', 'control', 'mailMerge', 'attachedTemplate', 'webVideoPr']);
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const localOf = (n) => n.slice(n.indexOf(':') + 1);
/** W-j: no tag may hold more attributes, and no value that is decoded may be longer, so a small file cannot use up the memory. Genuine files are far below both. */
const MAX_ATTRS = 1000; const MAX_VALUE = 32 * 1024;
/** Reads the same number codes as W-e accepts (up to 40 digits). */
const decode = (t) => {
  if (t.length > MAX_VALUE) refuse();
  return t.includes('&') ? t.replace(/&(?:(amp|lt|gt|quot|apos)|#x([0-9A-Fa-f]{1,40})|#(\d{1,40}));/g, (_m, n, h, d) => (n ? NAMED[n] : String.fromCodePoint(Math.min(0x10ffff, h ? parseInt(h, 16) : Number(d))))) : t;
};

/** W-e: the text of an XML part, after its declaration. */
function xmlText(b, noCodes) {
  const s = new TextDecoder('utf-8', { fatal: true }).decode(b); // drops one UTF-8 mark
  if (s.includes('\0')) refuse();
  let i = 0;
  const decl = /^<\?xml(?=[ \t\r\n])([^<>?]*)\?>/.exec(s.slice(0, 400));
  if (decl) {
    const enc = /encoding[ \t\r\n]*=[ \t\r\n]*["']([^"']*)["']/.exec(decl[1]);
    if (enc && enc[1].toLowerCase() !== 'utf-8') refuse();
    i = decl[0].length;
  }
  if (s.indexOf('<?', i) >= 0 || s.indexOf('<!', i) >= 0) refuse();
  if (s.includes('&#')) {
    if (noCodes) refuse();
    for (let k = s.indexOf('&#'); k >= 0; k = s.indexOf('&#', k + 2)) {
      const m = at(/&#(?:x([0-9A-Fa-f]{1,40})|(\d{1,40}));/y, s, k);
      if (!m) refuse();
      const c = m[1] ? parseInt(m[1], 16) : Number(m[2]);
      if (c > 0x10ffff || (c < 128 && /[A-Za-z0-9]/.test(String.fromCharCode(c)))) refuse();
    }
  }
  return [s, i];
}
const TAG_NAME = /[A-Za-z_][\w.:-]*/y;
const ATTRIBUTE = /[ \t\r\n]+([A-Za-z_][\w.:-]*)[ \t\r\n]*=[ \t\r\n]*(?:"([^"<]*)"|'([^'<]*)')/y;
const TAG_END = /[ \t\r\n]*(\/?)>/y;
/** Reads a part once, handing each tag and each piece of text to `on`. No tag is kept. */
function readXml([s, from], on) {
  let i = from;
  for (;;) {
    const lt = s.indexOf('<', i);
    const text = lt < 0 ? s.slice(i) : s.slice(i, lt);
    if (text) on.text?.(text);
    if (lt < 0) return;
    let j = lt + 1;
    const close = s[j] === '/';
    if (close) j++;
    const n = at(TAG_NAME, s, j);
    if (!n) refuse();
    j += n[0].length;
    const attrs = []; const locals = new Set();
    if (!close) {
      for (let a; (a = at(ATTRIBUTE, s, j)); j += a[0].length) {
        const name = a[1];
        if (name !== 'xmlns' && !name.startsWith('xmlns:')) { const l = localOf(name); if (locals.has(l)) refuse(); locals.add(l); }
        if (attrs.push([name, a[2] ?? a[3]]) > MAX_ATTRS) refuse();
      }
    }
    const e = at(TAG_END, s, j);
    if (!e || (close && e[1])) refuse();
    i = j + e[0].length;
    on.tag({ name: n[0], close, self: e[1] === '/', attrs });
  }
}

/** W-h: the only field codes. */
const SWITCH = ' *\\\\(?:[hnt]|o +"[^"\\\\]*")';
const FIELD_CODES = [
  /^ *(?:PAGE|NUMPAGES)(?: *\\\* *[A-Za-z]+)* *$/,
  new RegExp(`^ *HYPERLINK +"(?:https?://|mailto:|tel:)[^"\\\\]*"(?:${SWITCH})* *$`),
  new RegExp(`^ *HYPERLINK *\\\\l +"[^"\\\\]*"(?:${SWITCH})* *$`),
];
const checkCode = (c) => { if (c.includes('&#') || !FIELD_CODES.some((re) => re.test(decode(c)))) refuse(); };
/** W-f to W-i for one part under word/. `web` holds the Ids of the part's own web links: a picture may not name one (W-d). */
function wordPart(web) {
  let state = 'none'; let code = []; let inRun = false; let rPr = 0; let inCode = false; let openFieldChar = false; let simple = 0;
  return {
    text(t) {
      if (openFieldChar) refuse();
      if (inCode) code.push(t); else if (state === 'code' && t.trim() !== '') refuse();
    },
    tag({ name, close, self, attrs }) {
      const local = localOf(name);
      if (REFUSED_TAGS.has(local)) refuse();
      for (const [k, v] of attrs) {
        const l = localOf(k);
        // A namespace has one spelling: with no & in it, what is compared here is what a reader sees.
        if (k === 'xmlns' || k.startsWith('xmlns:')) { if (v.includes('&') || WORD_NS.includes(v) !== (k === 'xmlns:w')) refuse(); continue; }
        // `link` loads a picture from outside the file, whatever type the link it names claims to be. `embed`, and an older picture's `id` or `relid`, must not name a web link.
        if (l === 'href' || l === 'src' || l === 'link') refuse();
        if ((l === 'embed' || (localOf(name) === 'imagedata' && (l === 'id' || l === 'relid'))) && web?.has(decode(v))) refuse();
      }
      if (openFieldChar) { if (name === 'w:fldChar' && close) { openFieldChar = false; return; } refuse(); }
      if (inCode) { if (name === 'w:instrText' && close) { inCode = false; return; } refuse(); }
      if (name === 'w:r' && !self) inRun = !close;
      if (name === 'w:instrText') { if (state !== 'code' || !inRun || rPr || close || self) refuse(); inCode = true; return; }
      if (name === 'w:fldChar') {
        if (close || simple || rPr) refuse();
        const kind = attrs.find(([k]) => k === 'w:fldCharType')?.[1];
        if (kind === 'begin') { if (state !== 'none') refuse(); state = 'code'; code = []; }
        else if (kind === 'separate') { if (state !== 'code') refuse(); checkCode(code.join('')); state = 'result'; }
        else if (kind === 'end') { if (state === 'none') refuse(); if (state === 'code') checkCode(code.join('')); state = 'none'; }
        else refuse();
        openFieldChar = !self;
        return;
      }
      if (name === 'w:fldSimple') {
        if (close) { simple--; return; }
        if (state !== 'none' || simple) refuse();
        const instr = attrs.find(([k]) => k === 'w:instr');
        if (!instr) refuse();
        checkCode(instr[1]);
        if (!self) simple++;
        return;
      }
      if (name === 'w:rPr' && !self) { rPr += close ? -1 : 1; return; }
      if (state === 'code' && !(rPr > 0 && name.startsWith('w:')) && !['w:r', 'w:rPr', 'w:proofErr', 'w:bookmarkStart', 'w:bookmarkEnd'].includes(name)) refuse();
    },
    end() { if (state !== 'none' || inCode || openFieldChar || simple) refuse(); },
  };
}
const only = (attrs, names) => { for (const [k] of attrs) if (!names.includes(k) && k !== 'xmlns') refuse(); };
/** W-c. */
function contentTypes(text, names) {
  const byExt = new Map(); const byPart = new Map();
  readXml(text, {
    text: (t) => { if (t.trim()) refuse(); },
    tag({ name, close, attrs }) {
      const a = Object.fromEntries(attrs.map(([k, v]) => [k, decode(v)]));
      if (name === 'Types') return only(attrs, []);
      if (name === 'Default') {
        if (close) return;
        only(attrs, ['Extension', 'ContentType']);
        const e = (a.Extension ?? refuse()).toLowerCase();
        if (byExt.has(e) || !Object.hasOwn(DEFAULTS, e) || DEFAULTS[e] !== a.ContentType) refuse();
        byExt.set(e, a.ContentType);
      } else if (name === 'Override') {
        if (close) return;
        only(attrs, ['PartName', 'ContentType']);
        const p = a.PartName ?? refuse();
        const n = p.slice(1);
        if (p[0] !== '/' || byPart.has(n) || !typeOf(n) || typeOf(n) !== a.ContentType) refuse();
        byPart.set(n, a.ContentType);
      } else refuse();
    },
  });
  for (const n of names) if (n !== '[Content_Types].xml' && (byPart.get(n) ?? byExt.get(ext(n))) !== typeOf(n)) refuse();
}
/** W-d. Answers how many main document links the part holds, and puts the Ids of its web links in `web`. */
function links(part, text, names, web) {
  const base = part.replace(/_rels\/[^/]*$/, '');
  let main = 0;
  readXml(text, {
    text: (t) => { if (t.trim()) refuse(); },
    tag({ name, close, attrs }) {
      if (name === 'Relationships') return only(attrs, []);
      if (name !== 'Relationship') refuse();
      if (close) return;
      only(attrs, ['Id', 'Type', 'Target', 'TargetMode']);
      const a = Object.fromEntries(attrs.map(([k, v]) => [k, decode(v)]));
      const kind = (a.Type ?? refuse()).split('/').pop(); const target = a.Target ?? refuse();
      if (a.TargetMode !== undefined && a.TargetMode !== 'Internal' && a.TargetMode !== 'External') refuse();
      if (kind === 'hyperlink') { if (a.TargetMode !== 'External' || !/^(?:https?:\/\/|mailto:|tel:)/.test(target)) refuse(); web.add(a.Id); return; }
      if (a.TargetMode === 'External' || !Object.hasOwn(LINKS, kind)) refuse();
      const path = [];
      for (const x of (target.startsWith('/') ? target.slice(1) : base + target).split('/')) { if (x === '..') { if (!path.length) refuse(); path.pop(); } else if (x !== '.') path.push(x); }
      const to = path.join('/');
      if (!names.includes(to) || !LINKS[kind].test(to)) refuse();
      if (kind === 'officeDocument') main++;
    },
  });
  return main;
}
/** W-a: an extra field, skipped by its length; Zip64 and a second name are refused. */
function extraField(b) {
  let i = 0;
  while (i < b.length) {
    if (i + 4 > b.length) refuse();
    const id = b.readUInt16LE(i); const n = b.readUInt16LE(i + 2);
    if (id === 0x0001 || id === 0x7075) refuse();
    i += 4 + n;
  }
  if (i !== b.length) refuse();
}
const FLAGS = 0x080e;
/** W-a to W-j. The directory rules of plainDocx ran first. */
function checkDocx(buf) {
  let e = -1;
  for (let i = buf.length - 22; i >= 0; i--) if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) refuse();
  const total = buf.readUInt16LE(e + 10); const dir = buf.readUInt32LE(e + 16);
  let p = dir; let next = 0; const parts = []; const lower = new Set();
  for (let n = 0; n < total; n++) {
    const nl = buf.readUInt16LE(p + 28); const xl = buf.readUInt16LE(p + 30); const cl = buf.readUInt16LE(p + 32);
    const name = buf.subarray(p + 46, p + 46 + nl).toString('latin1');
    const flags = buf.readUInt16LE(p + 8); const method = buf.readUInt16LE(p + 10); const packed = buf.readUInt32LE(p + 20); const full = buf.readUInt32LE(p + 24); const start = buf.readUInt32LE(p + 42);
    if (flags & ~FLAGS || start !== next) refuse();
    extraField(buf.subarray(p + 46 + nl, p + 46 + nl + xl));
    if (name !== '[Content_Types].xml' && !typeOf(name)) refuse();
    if (lower.has(name.toLowerCase())) refuse();
    lower.add(name.toLowerCase());
    if (buf.readUInt32LE(start) !== 0x04034b50 || buf.readUInt16LE(start + 6) !== flags || buf.readUInt16LE(start + 8) !== method) refuse();
    const lnl = buf.readUInt16LE(start + 26); const lxl = buf.readUInt16LE(start + 28);
    if (buf.subarray(start + 30, start + 30 + lnl).toString('latin1') !== name) refuse();
    extraField(buf.subarray(start + 30 + lnl, start + 30 + lnl + lxl));
    const data = start + 30 + lnl + lxl;
    next = data + packed;
    if (flags & 8) next += buf.readUInt32LE(next) === 0x08074b50 ? 16 : 12;
    parts.push({ name, method, full, data, packed });
    p += 46 + nl + xl + cl;
  }
  if (next !== dir || p !== e) refuse();
  const names = parts.map((x) => x.name);
  let left = MB16;
  const xml = (x, noCodes) => {
    if (x.full > left) refuse();
    left -= x.full;
    const data = buf.subarray(x.data, x.data + x.packed);
    const out = x.method === 0 ? data : x.full === 0 ? refuse() : inflateRawSync(data, { maxOutputLength: x.full });
    if (out.length !== x.full) refuse();
    return xmlText(out, noCodes);
  };
  contentTypes(xml(parts.find((x) => x.name === '[Content_Types].xml'), true), names);
  let main = 0;
  // The links first: each part is then read knowing which of its Ids are web links.
  const webLinks = new Map();
  for (const x of parts) {
    if (!x.name.endsWith('.rels')) continue;
    const web = new Set();
    const m = links(x.name, xml(x, true), names, web);
    if (m && x.name !== '_rels/.rels') refuse();
    main += m;
    webLinks.set(x.name.replace('_rels/', '').slice(0, -'.rels'.length), web);
  }
  for (const x of parts) {
    if (x.name === '[Content_Types].xml' || !x.name.endsWith('.xml')) continue;
    if (x.name.startsWith('word/')) { const on = wordPart(webLinks.get(x.name)); readXml(xml(x, false), on); on.end(); } else readXml(xml(x, false), { tag() {} });
  }
  if (main !== 1) refuse();
}

/** D-442.6: the limits, on the numbers the file's own directory declares (nothing is unpacked). */
const MAX_ENTRIES = 500; const MAX_NAME = 255; const MAX_PART = 50 * MB; const MAX_TOTAL = 100 * MB; const RATIO = 100; const RATIO_FROM = MB;

/** D-321.11 and D-442.5: a plain .docx, judged from its first bytes and its central directory. A read past the end throws (the caller refuses the file). */
function plainDocx(head, tail, size) {
  if (head.readUInt32LE(0) !== 0x04034b50) return false;
  const start = size - tail.length;
  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) return false;
  if (e + 22 + tail.readUInt16LE(e + 20) !== tail.length) return false;
  if (tail.readUInt16LE(e + 4) !== 0 || tail.readUInt16LE(e + 6) !== 0) return false;
  const total = tail.readUInt16LE(e + 10); const cdSize = tail.readUInt32LE(e + 12); const cdOff = tail.readUInt32LE(e + 16);
  if (tail.readUInt16LE(e + 8) !== total || total > MAX_ENTRIES) return false;
  if (cdSize === 0xffffffff || cdOff === 0xffffffff) return false;
  if (e >= 20 && tail.readUInt32LE(e - 20) === 0x07064b50) return false;
  if (cdOff < start || cdOff + cdSize > start + e) return false;
  let p = cdOff - start; let unpacked = 0; const names = [];
  for (let n = 0; n < total; n++) {
    if (p + 46 > e || tail.readUInt32LE(p) !== 0x02014b50) return false;
    const flags = tail.readUInt16LE(p + 8); const method = tail.readUInt16LE(p + 10);
    const packed = tail.readUInt32LE(p + 20); const full = tail.readUInt32LE(p + 24);
    const nl = tail.readUInt16LE(p + 28); const xl = tail.readUInt16LE(p + 30); const cl = tail.readUInt16LE(p + 32);
    if (flags & 1) return false;
    if (method !== 0 && method !== 8) return false;
    if (nl > MAX_NAME || full > MAX_PART) return false;
    if (full > RATIO_FROM && full > RATIO * packed) return false;
    unpacked += full;
    if (unpacked > MAX_TOTAL) return false;
    const name = tail.subarray(p + 46, p + 46 + nl).toString('utf8');
    if (name.startsWith('/') || name.includes('\\') || name.split('/').includes('..')) return false;
    names.push(name);
    p += 46 + nl + xl + cl;
  }
  if (!names.includes('[Content_Types].xml') || !names.includes('word/document.xml')) return false;
  for (const raw of names) {
    const n = raw.toLowerCase();
    if (n.split('/').pop() === 'vbaproject.bin' || n === 'word/vbadata.xml' || n.startsWith('word/embeddings/') || n.startsWith('word/activex/')) return false;
  }
  return true;
}

async function isTheirHiringManager(event, row, tenant) {
  const me = callerId(event);
  if (!isManager(event) || !hiringManagerOf(row, me) || typeof row.role_id !== 'string' || row.role_id === '') return false;
  const role = await get(ROLES(), { pk: `TENANT#${tenant}`, sk: `ROLE#${row.role_id}` });
  return !!role && role.hiring_manager_id === me;
}

const ROUTES = {
  'POST /v1/candidates/{id}/cv/upload-link': 'link',
  'PUT /v1/candidates/{id}/cv': 'save',
  'GET /v1/candidates/{id}/cv': 'read',
  'POST /v1/candidates/{id}/cv/open': 'open',
  'DELETE /v1/candidates/{id}/cv': 'remove',
};

/** NH-442: any error that is not a deliberate answer leaves one CV_FAILED line (company and route only) and is thrown on, so the error alarm fires. */
export const handler = async (event) => {
  try { return await answer(event); } catch (e) {
    const claim = event?.requestContext?.authorizer?.jwt?.claims?.tenant_id;
    log(typeof claim === 'string' ? claim : '', event?.routeKey ?? event?.requestContext?.routeKey ?? '', 'CV_FAILED');
    throw e;
  }
};

async function answer(event) {
  const rk = event?.routeKey ?? event?.requestContext?.routeKey ?? '';
  const what = ROUTES[rk];
  if (!what) return notFound();
  const write = what === 'link' || what === 'save' || what === 'remove';
  const claimTenant = event?.requestContext?.authorizer?.jwt?.claims?.tenant_id;
  const done = (r, outcome) => { log(typeof claimTenant === 'string' ? claimTenant : '', rk, outcome); return r; };
  if (write && !isRecruiter(event)) return done(forbidden(), 'CV_REFUSED');
  const body = bodyOf(event);
  if (body === null) return done(bad('INVALID_FIELD', { field: 'body' }), 'CV_REFUSED');
  if (NOT_ALLOWED.some((k) => Object.prototype.hasOwnProperty.call(body, k))) return done(bad('NOT_ALLOWED'), 'CV_REFUSED');
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return done(refusal, 'CV_REFUSED');
  if (write) { const p = refuseWhilePaused(event); if (p) return done(p, 'CV_REFUSED'); }
  const off = await requireModule(event, 'recruitment');
  if (off) return done(off, 'CV_REFUSED');
  const id = event.pathParameters?.id;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(id)) return done(notFound(), 'CV_REFUSED');
  const row = await get(STATE(), { PK: `CANDIDATE#${id}`, SK: 'SAGA' });
  if (!row || row.tenant_id === undefined || !ownsRow(row, tenantId) || row.removing_at !== undefined) return done(notFound(), 'CV_REFUSED');
  const recruiter = isRecruiter(event);
  if (!write && !recruiter && !(await isTheirHiringManager(event, row, tenantId))) return done(notFound(), 'CV_REFUSED');
  const prefix = prefixOf(tenantId, id);
  const cvKey = { PK: `CANDIDATE#${id}`, SK: 'CV' };
  const person = callerId(event);

  if (what === 'link') {
    const { file_name, content_type, file_size } = body;
    if (!checkName(file_name)) return done(bad('INVALID_FIELD', { field: 'file_name' }), 'CV_REFUSED');
    if (!TYPES.includes(content_type)) return done(bad('INVALID_FIELD', { field: 'content_type' }), 'CV_REFUSED');
    if (!nameFits(file_name, content_type)) return done(bad('INVALID_FIELD', { field: 'file_name' }), 'CV_REFUSED');
    if (!Number.isInteger(file_size) || file_size < 1 || file_size > MAX) return done(bad('INVALID_FIELD', { field: 'file_size' }), 'CV_REFUSED');
    const key = `${prefix}${ulid()}`;
    const upload_url = await getSignedUrl(s3, new PutObjectCommand({ Bucket: BUCKET(), Key: key, ContentType: content_type, ContentLength: file_size }), { expiresIn: 900, signableHeaders: new Set(['content-type', 'content-length']) });
    return done(noStore(json(200, { upload_url, key, expires_in: 900 })), 'CV_LINK_MADE');
  }

  if (what === 'read') {
    const cv = await get(STATE(), cvKey);
    return done(noStore(json(200, { cv: cv ? { file_name: cv.file_name, content_type: cv.content_type, size: cv.size, added_at: cv.added_at, added_by_name: cv.added_by_name, can_change: recruiter } : null })), 'CV_READ');
  }

  if (what === 'open') {
    const cv = await get(STATE(), cvKey);
    if (!cv) return done(notFound(), 'CV_REFUSED');
    try { await recordView({ tenantId, personId: person, kind: 'CV_OPENED', candidateId: id, required: true }); } catch { return done(json(500, { error: 'Something went wrong' }), 'CV_REFUSED'); }
    const name = String(cv.file_name ?? 'cv').replace(/[^A-Za-z0-9._ -]/g, '_') || 'cv';
    const url = await getSignedUrl(s3, getCommand({ Key: cv.key, VersionId: cv.version_id, ResponseContentType: cv.content_type, ResponseContentDisposition: `${cv.content_type === PDF ? 'inline' : 'attachment'}; filename="${name}"` }), { expiresIn: 300 });
    return done(noStore(json(200, { url, expires_in: 300 })), 'CV_OPENED');
  }

  if (what === 'remove') {
    const cv = await get(STATE(), cvKey);
    if (!cv) return done(notFound(), 'CV_REFUSED');
    const files = await versionsUnder(prefix);
    try { await deleteAll(files); } catch { return done(json(500, { error: 'Something went wrong' }), 'CV_REFUSED'); }
    await db.send(new DeleteItemCommand({ TableName: STATE(), Key: marshall(cvKey) }));
    await recordView({ tenantId, personId: person, kind: 'CV_REMOVED', candidateId: id });
    return done(json(200, { cv: null }), 'CV_REMOVED');
  }

  // save
  const { key, file_name } = body;
  if (typeof key !== 'string' || !key.startsWith(prefix) || !ULID.test(key.slice(prefix.length))) return done(bad('INVALID_KEY'), 'CV_REFUSED');
  if (!checkName(file_name)) return done(bad('INVALID_FIELD', { field: 'file_name' }), 'CV_REFUSED');
  let head;
  try { head = await s3.send(new HeadObjectCommand({ Bucket: BUCKET(), Key: key })); } catch (e) {
    // A missing key answers 403 on the real bucket (no s3:ListBucket) and 404 elsewhere; anything else is a real fault.
    const code = e?.$metadata?.httpStatusCode;
    if (code === 403 || code === 404 || e?.name === 'NotFound' || e?.name === 'NoSuchKey') return done(bad('INVALID_KEY'), 'CV_REFUSED');
    throw e;
  }
  const size = Number(head.ContentLength); const type = head.ContentType; const versionId = head.VersionId;
  if (!versionId || !(size >= 1 && size <= MAX) || !TYPES.includes(type)) return done(bad('INVALID_KEY'), 'CV_REFUSED');
  // The upload stays: a retry with the right name on the same key works.
  if (!nameFits(file_name, type)) return done(bad('INVALID_FIELD', { field: 'file_name' }), 'CV_REFUSED');
  // NH-446: one read of the whole checked version; a body of another length than HeadObject said is not that file.
  const all = await wholeOf(key, versionId, size);
  let ok = false;
  try {
    ok = all.length === size && (type === PDF ? (checkPdf(all), true) : plainDocx(all, all.subarray(size - Math.min(size, TAIL)), size) && (checkDocx(all), true));
  } catch { ok = false; }
  if (!ok) {
    // Only the version that was checked goes: the saved CV may be an older version of this same key (D-446.3).
    try { await deleteAll([{ Key: key, VersionId: versionId }]); } catch { /* swept later */ }
    return done(bad('NOT_A_CV_FILE'), 'CV_REFUSED');
  }
  const before = await get(STATE(), cvKey);
  const now = new Date().toISOString();
  const claims = event.requestContext.authorizer.jwt.claims;
  const addedByName = [claims.given_name, claims.family_name].filter((x) => typeof x === 'string' && x).join(' ');
  const item = stampTenant({ PK: cvKey.PK, SK: 'CV', candidate_id: id, key, version_id: versionId, file_name: String(file_name).slice(0, 200), content_type: type, size, added_at: now, added_by: person, added_by_name: addedByName }, tenantId);
  try {
    await db.send(new TransactWriteItemsCommand({ TransactItems: [
      { ConditionCheck: { TableName: STATE_NAME, Key: marshall({ PK: `CANDIDATE#${id}`, SK: 'SAGA' }), ConditionExpression: 'attribute_exists(PK) AND tenant_id = :t AND attribute_not_exists(removing_at)', ExpressionAttributeValues: marshall({ ':t': tenantId }) } },
      { Put: { TableName: STATE_NAME, Item: marshall(item) } },
    ] }));
  } catch (e) {
    if (e?.name !== 'TransactionCanceledException') throw e;
    await deleteKey(tenantId, id, key);
    return done(notFound(), 'CV_REFUSED');
  }
  try {
    const now2 = await get(STATE(), cvKey);
    const keep = (o) => now2 && o.Key === now2.key && o.VersionId === now2.version_id;
    await deleteAll((await versionsUnder(prefix)).filter((o) => !keep(o)));
  } catch { log(tenantId, rk, 'CV_OLD_NOT_REMOVED'); }
  await recordView({ tenantId, personId: person, kind: before ? 'CV_REPLACED' : 'CV_ADDED', candidateId: id });
  return done(json(200, { cv: { file_name: item.file_name, content_type: type, size, added_at: now, added_by_name: addedByName } }), 'CV_SAVED');
}
