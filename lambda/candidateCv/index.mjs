/**
 * NH-321 step A candidateCv: one CV per candidate in the upload bucket under
 * recruitment/<tenant>/candidates/<id>/cv/<ULID>. Recruiters add, replace and remove it; Recruiters and the role's named hiring
 * manager read and open it. The company comes from the sign-in only. Logs hold company, route and outcome only.
 */
import { randomBytes } from 'node:crypto';
import { inflateSync, inflateRawSync, constants as zlibConstants } from 'node:zlib';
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
 * NH-446 content check. A refusal is a thrown `Refused`; the save turns any throw in here into NOT_A_CV_FILE.
 * This is a check written for CVs, not a full PDF or Word parser and not a virus scan (D-446.1, D-446.8).
 */
class Refused extends Error {}
const refuse = () => { throw new Refused('refused'); };

const MB16 = 16 * MB;
/** D-446.5.5: the names that run a script, start a program, carry a file or hide the file from this check. Compared after #xx decoding. */
const PDF_REFUSED = /\/(?:JavaScript|JS|Launch|EmbeddedFiles?|RichMedia|XFA|EF|FileAttachment|GoToE|SubmitForm|ImportData|Encrypt)(?![A-Za-z0-9])/;
const ENCRYPT = /\/Encrypt(?![A-Za-z0-9])/;
const NUMBER_CHARS = '0123456789+-.';
/** End of the run of number characters at i (pdf.js reads any such run as a number: a bare sign is 0, a minus inside is skipped). */
function numberEnd(s, i) { let j = i; while (j < s.length && NUMBER_CHARS.includes(s[j])) j++; return j; }
/**
 * NH-446.2: does t hold an `obj` that a reader could take as the end of an object header? Looked for from each `obj`, backwards: the
 * nearest character before it, past white space, is a number character, or a line break was passed and the line before holds a %.
 * `skip(p)` says an `obj` at p is a header the walk took. One pass: each gap and each line is looked at by at most one `obj`.
 */
function headerEndIn(t, skip) {
  for (let p = t.indexOf('obj'); p >= 0; p = t.indexOf('obj', p + 1)) {
    if (skip?.(p)) continue;
    let q = p - 1; let broke = false;
    while (q >= 0 && isSpace(t[q])) { if (t[q] === '\n' || t[q] === '\r') broke = true; q--; }
    if (q < 0) continue;
    if (NUMBER_CHARS.includes(t[q])) return true;
    if (broke) for (let r = q; r >= 0 && t[r] !== '\n' && t[r] !== '\r'; r--) if (t[r] === '%') return true;
  }
  return false;
}
/** NH-446.2: does t hold the keyword stream, outside literal strings and comments? */
function hasStreamWord(t) {
  for (let i = 0; i < t.length; ) {
    const c = t[i];
    if (c === '(') { i = skipLiteral(t, i); continue; }
    if (c === '%') { while (i < t.length && t[i] !== '\n' && t[i] !== '\r') i++; continue; }
    if (isRegular(c)) { let j = i; while (j < t.length && isRegular(t[j])) j++; if (j - i === 6 && t.startsWith('stream', i)) return true; i = j; continue; }
    i++;
  }
  return false;
}
/** The object header at i, read token by token: { obj } (where its `obj` starts) or { next } (where the walk goes on). */
function headerAt(s, i) {
  const a = numberEnd(s, i); const g1 = skipGap(s, a);
  if (g1 === a) return { next: a };
  const b = numberEnd(s, g1);
  if (b === g1) return { next: g1 };
  const g2 = skipGap(s, b);
  if (s.startsWith('obj', g2) && !isRegular(s[g2 + 3])) return { obj: g2 };
  return { next: g1 };
}
const NAME_WITH_HASH = /\/[^\0\t\n\f\r ()<>[\]{}\/%]*#[^\0\t\n\f\r ()<>[\]{}\/%]*/g;
const FIRST = /\/First(?![A-Za-z0-9])/g;
/** Does `re` match in t, with every name that holds a # read after #xx decoding? One name at a time, so no copy of t is made. */
function namesHit(t, re) {
  re.lastIndex = 0;
  if (re.test(t)) return true;
  if (!t.includes('#')) return false;
  NAME_WITH_HASH.lastIndex = 0;
  for (let m; (m = NAME_WITH_HASH.exec(t)); ) { re.lastIndex = 0; if (re.test(`${unescapeNames(m[0])} `)) return true; }
  return false;
}
/** How many /First keys t holds, names with # read after #xx decoding. */
function firstKeys(t) {
  let n = (t.match(FIRST) ?? []).length;
  if (!t.includes('#')) return n;
  NAME_WITH_HASH.lastIndex = 0;
  for (let m; (m = NAME_WITH_HASH.exec(t)); ) n += (`${unescapeNames(m[0])} `.match(FIRST) ?? []).length;
  return n;
}
/** A PDF name may spell any character as #xx (/J#61vaScript is /JavaScript). */
const unescapeNames = (t) => (t.includes('#') ? t.replace(/#([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))) : t);
const isSpace = (c) => c === '\0' || c === '\t' || c === '\n' || c === '\f' || c === '\r' || c === ' ';
const isRegular = (c) => c !== undefined && !isSpace(c) && !'()<>[]{}/%'.includes(c);

/** Index after white space and comments. */
function skipGap(s, i) {
  for (;;) {
    while (i < s.length && isSpace(s[i])) i++;
    if (s[i] !== '%') return i;
    while (i < s.length && s[i] !== '\n' && s[i] !== '\r') i++;
  }
}
/** Index after the literal string that starts at s[i] === '(' (escapes and nested brackets). */
function skipLiteral(s, i) {
  let depth = 0;
  for (; i < s.length; i++) {
    if (s[i] === '\\') i++;
    else if (s[i] === '(') depth++;
    else if (s[i] === ')' && --depth === 0) return i + 1;
  }
  return s.length;
}
/** One PDF value at i: { v, end }. A dictionary keeps its entries in order, so a repeated key can be seen. */
function readValue(s, i, depth = 0) {
  if (depth > 50) refuse();
  i = skipGap(s, i);
  const c = s[i];
  if (c === '<' && s[i + 1] === '<') {
    const entries = [];
    i += 2;
    for (;;) {
      i = skipGap(s, i);
      if (i >= s.length) refuse();
      if (s[i] === '>' && s[i + 1] === '>') return { v: { t: 'dict', entries }, end: i + 2 };
      const k = readValue(s, i, depth + 1);
      if (k.v.t !== 'name') refuse();
      const val = readValue(s, k.end, depth + 1);
      entries.push([k.v.n, val.v]);
      i = val.end;
    }
  }
  if (c === '[') {
    const items = [];
    i++;
    for (;;) {
      i = skipGap(s, i);
      if (i >= s.length) refuse();
      if (s[i] === ']') return { v: { t: 'array', items }, end: i + 1 };
      const x = readValue(s, i, depth + 1);
      items.push(x.v);
      i = x.end;
    }
  }
  if (c === '(') return { v: { t: 'string' }, end: skipLiteral(s, i) };
  if (c === '<') {
    const e = s.indexOf('>', i);
    if (e < 0) refuse();
    return { v: { t: 'hex' }, end: e + 1 };
  }
  let j = c === '/' ? i + 1 : i;
  while (j < s.length && isRegular(s[j])) j++;
  if (c === '/') return { v: { t: 'name', n: unescapeNames(s.slice(i + 1, j)) }, end: j };
  if (j === i) refuse();
  const word = s.slice(i, j);
  if (/^[+-]?\d+$/.test(word)) {
    const ref = /^[\0\t\n\f\r ]+\d+[\0\t\n\f\r ]+R(?![^\0\t\n\f\r ()<>[\]{}/%])/.exec(s.slice(j, j + 40));
    if (ref) return { v: { t: 'ref' }, end: j + ref[0].length };
  }
  return { v: { t: /^[+-]?[\d.]+$/.test(word) ? 'num' : 'word', x: Number(word), w: word }, end: j };
}
const entryOf = (dict, key) => dict.entries.find(([k]) => k === key)?.[1];
/** pdf.js keeps the last of two equal keys, so a repeated key could hide a value from this check (R2-2). */
function noRepeatedKeys(v) {
  if (v.t === 'dict') {
    const keys = v.entries.map(([k]) => k);
    if (new Set(keys).size !== keys.length) refuse();
    v.entries.forEach(([, x]) => noRepeatedKeys(x));
  } else if (v.t === 'array') v.items.forEach(noRepeatedKeys);
}
const hasPredictor = (v) => {
  if (v.t === 'dict') return v.entries.some(([k, x]) => (k === 'Predictor' && !(x.t === 'num' && x.x <= 1)) || hasPredictor(x));
  return v.t === 'array' && v.items.some(hasPredictor);
};

/** D-446.5.3: one object stream, unpacked under the rules for its dictionary. `left` is what the 16 MB budget has left. */
function unpackObjectStream(dict, data, left) {
  for (const k of ['F', 'DP', 'FFilter', 'FDecodeParms']) if (entryOf(dict, k)) refuse();
  const f = entryOf(dict, 'Filter');
  let filters = [];
  if (f?.t === 'name') filters = [f];
  else if (f?.t === 'array') filters = f.items;
  else if (f !== undefined) refuse();
  if (!filters.every((x) => x.t === 'name' && x.n === 'FlateDecode')) refuse();
  const p = entryOf(dict, 'DecodeParms');
  const isNull = (x) => x.t === 'word' && x.w === 'null';
  if (p !== undefined) {
    if (!(p.t === 'dict' || p.t === 'array' || isNull(p))) refuse();
    if (p.t === 'array' && p.items.some((x) => !(x.t === 'dict' || isNull(x)))) refuse();
    if (hasPredictor(p)) refuse();
  }
  let out = data;
  for (let n = 0; n < filters.length; n++) {
    if (left < 1) refuse();
    out = inflateSync(out, { finishFlush: zlibConstants.Z_SYNC_FLUSH, maxOutputLength: left });
  }
  return out;
}

/** D-446.5: the whole PDF. Throws when it is refused. */
function checkPdf(buf) {
  const s = buf.toString('latin1');
  if (!/^%PDF-\d\.\d/.test(s)) refuse();
  if (!s.slice(-1024).includes('%%EOF')) refuse();
  const objectText = []; // everything outside stream data
  let textFrom = 0; let unpacked = 0; let i = 0; let streams = 0;
  const accepted = new Set(); const textRanges = [];
  while (i < s.length) {
    const c = s[i];
    if (c === '%') { while (i < s.length && s[i] !== '\n' && s[i] !== '\r') i++; continue; }
    if (c === '(') { i = skipLiteral(s, i); continue; }
    if ((c === '<' && s[i + 1] === '<') || (c === '>' && s[i + 1] === '>')) { i += 2; continue; }
    if (c === '<') { const e = s.indexOf('>', i); i = e < 0 ? s.length : e + 1; continue; }
    const atNumber = NUMBER_CHARS.includes(c) && !(i > 0 && NUMBER_CHARS.includes(s[i - 1]));
    if (!atNumber) { i++; continue; }
    const header = headerAt(s, i);
    if (header.obj === undefined) { i = header.next; continue; }
    const afterHeader = header.obj + 3;
    accepted.add(header.obj);
    const k = skipGap(s, afterHeader);
    if (!(s[k] === '<' && s[k + 1] === '<')) { i = afterHeader; continue; }
    let d;
    try { d = readValue(s, k); } catch (e) { if (e instanceof Refused) { i = afterHeader; continue; } throw e; }
    let m = d.end;
    while (m < s.length && isSpace(s[m])) m++;
    if (!(s.startsWith('stream', m) && (s[m + 6] === '\n' || s[m + 6] === '\r'))) { i = d.end; continue; }
    // A stream: its data runs to where a direct /Length says endstream follows, else to the first endstream.
    const start = m + 6 + (s[m + 6] === '\r' && s[m + 7] === '\n' ? 2 : 1);
    noRepeatedKeys(d.v);
    const len = entryOf(d.v, 'Length');
    let end = -1;
    if (len?.t === 'num' && Number.isInteger(len.x) && len.x >= 0) {
      let q = start + len.x;
      while (q < s.length && isSpace(s[q])) q++;
      if (s.startsWith('endstream', q)) end = start + len.x;
    }
    if (end < 0) end = s.indexOf('endstream', start);
    if (end < 0) refuse();
    objectText.push(s.slice(textFrom, start)); textRanges.push([textFrom, start]);
    // Stream data is not scanned for names (binary data gives false hits), except for what a reader could act on by offset.
    const raw = s.slice(start, end);
    if (headerEndIn(raw) || namesHit(raw, ENCRYPT)) refuse();
    const type = entryOf(d.v, 'Type');
    if (entryOf(d.v, 'First') || (type?.t === 'name' && type.n === 'ObjStm')) {
      const plain = unpackObjectStream(d.v, buf.subarray(start, end), MB16 - unpacked);
      unpacked += plain.length;
      if (entryOf(d.v, 'First')) streams++;
      const text = plain.toString('latin1');
      // NH-446.2: no stream inside an object stream (the PDF rules forbid one; pdf.js reads one), so no /First and no stream word.
      if (unpacked > MB16 || namesHit(text, PDF_REFUSED) || hasStreamWord(text) || firstKeys(text) > 0) refuse();
    }
    textFrom = end;
    i = end;
  }
  objectText.push(s.slice(textFrom)); textRanges.push([textFrom, s.length]);
  if (objectText.some((t) => namesHit(t, PDF_REFUSED))) refuse();
  // Every /First must belong to an object stream that was unpacked: a reader finds object streams by the table, not by this walk.
  if (firstKeys(s) > streams) refuse();
  // An object header outside stream data that the walk did not take as an object start (in a comment, a string, a dictionary).
  for (const [from, to] of textRanges) {
    if (headerEndIn(s.slice(from, to), (p) => accepted.has(from + p))) refuse();
  }
}

// ---- Word (D-446.6)

const REFUSED_RELATIONSHIPS = ['/afchunk', '/attachedtemplate', '/oleobject', '/package', '/control', '/subdocument', '/vbaproject'];
const REFUSED_FIELDS = ['DDE', 'DDEAUTO', 'INCLUDETEXT', 'INCLUDE', 'LINK', 'DATABASE', 'IMPORT'];
const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
/** Character references and the five named entities, as an XML reader decodes them. Anything else is refused. */
function decodeEntities(t) {
  return t.replace(/&(#x[0-9A-Fa-f]+|#\d+|[A-Za-z]+);?/g, (all, e) => {
    if (!all.endsWith(';')) refuse();
    if (e[0] === '#') {
      const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (!(n >= 0 && n <= 0x10ffff)) refuse();
      return String.fromCodePoint(n);
    }
    if (!(e in NAMED_ENTITIES)) refuse();
    return NAMED_ENTITIES[e];
  });
}
/** The text of one XML part, without comments: UTF-8, or UTF-16 with its byte order mark (S-7). Any other encoding is refused. */
function partText(b) {
  let t; let utf16 = false;
  if (b[0] === 0xff && b[1] === 0xfe) { t = b.subarray(2).toString('utf16le'); utf16 = true; }
  else if (b[0] === 0xfe && b[1] === 0xff) {
    if (b.length % 2 !== 0) refuse();
    t = Buffer.from(b.subarray(2)).swap16().toString('utf16le');
    utf16 = true;
  } else t = (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? b.subarray(3) : b).toString('utf8');
  const decl = /^\s*<\?xml\b([^?]*)\?>/.exec(t);
  const encoding = decl ? /\bencoding\s*=\s*["']([^"']*)["']/.exec(decl[1])?.[1]?.toLowerCase() : undefined;
  if (encoding !== undefined && encoding !== (utf16 ? 'utf-16' : 'utf-8')) refuse();
  const rest = decl ? t.slice(decl[0].length) : t;
  if (rest.includes('<?') || /<!DOCTYPE|<!ENTITY|<!\[CDATA\[/i.test(t) || t.includes('\0')) refuse();
  return rest.replace(/<!--[\s\S]*?-->/g, '').replace(/<!--[\s\S]*$/, () => refuse());
}
/** The tags and text of an XML part by local name: { tag, end, attrs } or { text }. */
function* xmlTokens(x) {
  let i = 0;
  while (i < x.length) {
    const lt = x.indexOf('<', i);
    if (lt < 0) { yield { text: decodeEntities(x.slice(i)) }; break; }
    if (lt > i) yield { text: decodeEntities(x.slice(i, lt)) };
    let j = lt + 1; let quote = null;
    for (; j < x.length; j++) {
      const c = x[j];
      if (quote) { if (c === quote) quote = null; } else if (c === '"' || c === "'") quote = c; else if (c === '>') break;
    }
    if (j >= x.length) refuse();
    let inner = x.slice(lt + 1, j);
    const end = inner.startsWith('/');
    if (end) inner = inner.slice(1);
    if (inner.endsWith('/')) inner = inner.slice(0, -1);
    const name = /^\s*([^\s/>]+)/.exec(inner);
    if (!name) refuse();
    yield { tag: name[1].split(':').pop(), end, attrs: attributes(inner, name[0].length) };
    i = j + 1;
  }
}
/** The attributes of one tag, read in one pass: name = "value" or name = 'value'. Anything else is refused. */
function attributes(t, k) {
  const attrs = {};
  const space = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r';
  for (;;) {
    while (k < t.length && space(t[k])) k++;
    if (k >= t.length) return attrs;
    const a = k;
    while (k < t.length && !space(t[k]) && t[k] !== '=') k++;
    const key = t.slice(a, k);
    while (k < t.length && space(t[k])) k++;
    if (!key || t[k] !== '=') refuse();
    k++;
    while (k < t.length && space(t[k])) k++;
    const q = t[k];
    if (q !== '"' && q !== "'") refuse();
    const e = t.indexOf(q, k + 1);
    if (e < 0) refuse();
    attrs[key.split(':').pop()] = decodeEntities(t.slice(k + 1, e)).trim();
    k = e + 1;
  }
}
/** D-446.6.5: one field's code, with the offsets in it where a nested field began. */
function checkField(f) {
  const first = /^\s*([A-Za-z]+)/.exec(f.code);
  for (const at of f.nested) { // a field inside the first word (or before any word) builds the word from its result
    const before = f.code.slice(0, at);
    if (before.trim() === '' || /^\s*\S+$/.test(before)) refuse();
  }
  if (!first) return;
  const word = first[1].toUpperCase();
  if (REFUSED_FIELDS.includes(word)) refuse();
  if (word === 'INCLUDEPICTURE') {
    if (f.nested.length) refuse();
    for (const a of f.code.slice(first.index + first[0].length).match(/"[^"]*"?|[^\s"]+/g) ?? []) {
      const target = a.replace(/^"/, '').replace(/"$/, '').trim().toLowerCase();
      if (target.startsWith('\\\\') || target.startsWith('//') || target.startsWith('file:')) refuse();
    }
  }
}
function checkFields(tokens) {
  const open = [];
  let inCode = 0;
  for (const t of tokens) {
    if (t.text !== undefined) { if (inCode && open.length && !open[open.length - 1].separated) open[open.length - 1].code += t.text; continue; }
    if (t.tag === 'instrText') { inCode = t.end ? Math.max(0, inCode - 1) : inCode + 1; continue; }
    if (t.tag === 'fldSimple' && !t.end) { checkField({ code: t.attrs.instr ?? '', nested: [] }); continue; }
    if (t.tag !== 'fldChar' || t.end) continue;
    const kind = (t.attrs.fldCharType ?? '').toLowerCase();
    const top = open[open.length - 1];
    if (kind === 'begin') {
      if (top && !top.separated) top.nested.push(top.code.length);
      open.push({ code: '', nested: [], separated: false });
    } else if (kind === 'separate') { if (!top) refuse(); top.separated = true; }
    else if (kind === 'end') { if (!top) refuse(); checkField(open.pop()); }
  }
  if (open.length) refuse();
}

/** D-446.6.4: each Relationship judged as it is read, then handed on (no list of every tag is kept). */
function* relationshipsChecked(tokens) {
  for (const t of tokens) {
    if (t.tag === 'Relationship' && !t.end) {
      const kind = (t.attrs.Type ?? '').toLowerCase();
      if ((t.attrs.TargetMode ?? '').toLowerCase() === 'external' && !kind.endsWith('/hyperlink')) refuse();
      if (REFUSED_RELATIONSHIPS.some((r) => kind.endsWith(r))) refuse();
    }
    yield t;
  }
}
/** D-446.6: unpack the parts that matter from the whole file and judge them. The directory rules of plainDocx ran first. */
function checkDocx(buf) {
  let e = -1;
  for (let i = buf.length - 22; i >= 0; i--) if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) refuse();
  const total = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  const parts = [];
  for (let n = 0; n < total; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) refuse();
    const nl = buf.readUInt16LE(p + 28); const xl = buf.readUInt16LE(p + 30); const cl = buf.readUInt16LE(p + 32);
    if (buf.subarray(p + 46, p + 46 + nl).some((b) => b > 127)) refuse();
    parts.push({ name: buf.subarray(p + 46, p + 46 + nl).toString('utf8'), method: buf.readUInt16LE(p + 10), packed: buf.readUInt32LE(p + 20), full: buf.readUInt32LE(p + 24), at: buf.readUInt32LE(p + 42) });
    p += 46 + nl + xl + cl;
  }
  const lower = parts.map((x) => x.name.toLowerCase());
  if (new Set(lower).size !== lower.length || parts.some((x) => x.name.includes('%')) || lower.some((n) => n.endsWith('.piece'))) refuse();
  let left = MB16;
  const unpack = (x) => {
    if (buf.readUInt32LE(x.at) !== 0x04034b50) refuse();
    const nl = buf.readUInt16LE(x.at + 26); const xl = buf.readUInt16LE(x.at + 28);
    if (buf.readUInt16LE(x.at + 8) !== x.method || buf.subarray(x.at + 30, x.at + 30 + nl).toString('utf8') !== x.name) refuse();
    const start = x.at + 30 + nl + xl;
    const data = buf.subarray(start, start + x.packed);
    if (data.length !== x.packed || x.full > left) refuse();
    const out = x.method === 0 ? data : inflateRawSync(data, { maxOutputLength: x.full + 1 });
    if (out.length > x.full) refuse();
    left -= out.length;
    return out;
  };
  const types = parts.find((x) => x.name === '[Content_Types].xml');
  const typesText = partText(unpack(types));
  if (/macroenabled|vbaproject/i.test(decodeEntities(typesText))) refuse();
  const byEnding = {}; const byPart = {};
  for (const t of xmlTokens(typesText)) {
    if (t.end || t.text !== undefined) continue;
    if (t.tag === 'Default' && t.attrs.Extension) byEnding[t.attrs.Extension.toLowerCase()] = t.attrs.ContentType ?? '';
    if (t.tag === 'Override' && t.attrs.PartName !== undefined) {
      if (t.attrs.PartName.includes('%')) refuse();
      byPart[t.attrs.PartName.replace(/^\//, '').toLowerCase()] = t.attrs.ContentType ?? '';
    }
  }
  for (const x of parts) {
    if (x === types) continue;
    const n = x.name.toLowerCase();
    const type = (byPart[n] ?? byEnding[n.includes('.') ? n.split('.').pop() : ''] ?? '').split(';')[0].trim().toLowerCase();
    const rels = n.endsWith('.rels');
    if (!(rels || n.endsWith('.xml') || type.endsWith('+xml') || type.endsWith('/xml'))) continue;
    const tokens = xmlTokens(partText(unpack(x)));
    checkFields(rels ? relationshipsChecked(tokens) : tokens);
  }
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
