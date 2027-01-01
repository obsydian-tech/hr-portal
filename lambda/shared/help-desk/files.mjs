/** NH-463: the safety check of a PDF or Word file (spec section 5). Any doubt is a refusal: a thrown Refused, or any other error (BROKEN). */
import { inflateRawSync, inflateSync } from 'node:zlib';

export class Refused extends Error { constructor(code) { super(code); this.code = code; } }
const no = (code) => { throw new Refused(code); };
const MAX_UNPACKED = 64 * 1024 * 1024;

export const typeOf = (b) => {
  if (b.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (b.length > 3 && b.readUInt32BE(0) === 0xd0cf11e0) return 'old';
  if (b.length > 3 && b.readUInt32LE(0) === 0x04034b50) return 'word';
  return null;
};

// ---------------------------------------------------------------- PDF, look 1
const WS = '[\\0\\t\\n\\f\\r ]';
const GAP = `(?:${WS}|%[^\\r\\n]*[\\r\\n])*`;
const HIDDEN = new RegExp(`[0-9.+-]${GAP}obj(?![A-Za-z])`);
const TRAIL = new RegExp(`trailer${GAP}<<`);
const NAMES = new Set('JavaScript JS Launch EmbeddedFile EmbeddedFiles EF FileAttachment GoToE GoToR RichMedia Rendition Movie Sound 3D XFA SubmitForm ImportData'.split(' '));
const isWs = (c) => c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32;
const unhash = (n) => n.replace(/#([0-9a-f]{2})/gi, (_m, h) => String.fromCharCode(parseInt(h, 16)));
export const okPdfAddress = (u) => /^(https?:|mailto:|tel:|www\.)/i.test(u);

/** Rule 6: an object header or a trailer in a piece that is stepped over. */
function hides(t) {
  return HIDDEN.test(t) || TRAIL.test(t);
}

function textAt(t, at) {
  let i = at;
  if (t[i] === '<') {
    const end = t.indexOf('>', i);
    let h = t.slice(i + 1, end).replace(/[^0-9a-f]/gi, '');
    if (h.length % 2) h += '0';
    return Buffer.from(h, 'hex').toString('latin1');
  }
  let depth = 0;
  let out = '';
  for (; i < t.length; i += 1) {
    const c = t[i];
    if (c === '\\') {
      const m = /^\\([0-7]{1,3}|\r\n|[\s\S])/.exec(t.slice(i, i + 4));
      if (!m) break;
      i += m[0].length - 1;
      const x = m[1];
      if (/^[0-7]/.test(x)) out += String.fromCharCode(parseInt(x, 8) & 255);
      else if (!/^[\r\n]/.test(x)) out += { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' }[x] ?? x;
      continue;
    }
    if (c === '(') { if (depth) out += c; depth += 1; } else if (c === ')') { depth -= 1; if (!depth) break; out += c; } else out += c;
  }
  return out;
}

/** Rules 3 and 4 over one text. */
function names(t) {
  let risky = false;
  for (const m of t.matchAll(/\/([^\0\t\n\f\r ()<>[\]{}/%]*)/g)) {
    const n = unhash(m[1]);
    if (n === 'Encrypt') no('PASSWORD');
    if (NAMES.has(n)) risky = true;
    if (n !== 'URI') continue;
    let p = m.index + m[0].length;
    for (;;) {
      while (isWs(t.charCodeAt(p))) p += 1;
      if (t[p] !== '%') break;
      while (p < t.length && t[p] !== '\n' && t[p] !== '\r') p += 1;
    }
    const c = t[p] ?? '';
    if (c === '(' || (c === '<' && t[p + 1] !== '<')) { if (!okPdfAddress(textAt(t, p))) risky = true; } else if (c === '<' || /[0-9+.-]/.test(c)) risky = true;
  }
  if (risky) no('RISKY');
}

export function checkPdf(b) {
  const s = b.toString('latin1');
  const n = s.length;
  const out = [];
  const packed = [];
  let hidden = false;
  const step = (from, to) => { if (hides(s.slice(from, to))) hidden = true; };
  let i = 0; let own = false; let first = false; let ready = false; let start = 0; let dictAt = 0; const open = [];
  while (i < n) {
    const c = s[i];
    if (isWs(s.charCodeAt(i))) { i += 1; continue; }
    if (c === '%') { let e = i; while (e < n && s[e] !== '\n' && s[e] !== '\r') e += 1; step(i, e + 1); i = e; continue; }
    if (c === '(') {
      let d = 0; let e = i;
      for (; e < n; e += 1) { if (s[e] === '\\') e += 1; else if (s[e] === '(') d += 1; else if (s[e] === ')') { d -= 1; if (!d) break; } }
      if (e >= n) no('BROKEN');
      step(i, e + 1); i = e + 1; ready = false; first = false; continue;
    }
    if (c === '<' && s[i + 1] === '<') {
      if (own && !open.length) { if (first) dictAt = i; else own = false; }
      first = false; open.push('<'); i += 2; ready = false; continue;
    }
    if (c === '<') { const e = s.indexOf('>', i); if (e < 0) no('BROKEN'); step(i, e + 1); i = e + 1; ready = false; first = false; continue; }
    if (c === '>' && s[i + 1] === '>') { ready = false; if (open.at(-1) === '<') { open.pop(); ready = own && !open.length; } i += 2; continue; }
    if ('>[]{})'.includes(c)) { if (c === '[') open.push('['); if (c === ']' && open.at(-1) === '[') open.pop(); first = false; i += 1; ready = false; continue; }
    let e = i + 1;
    while (e < n && !isWs(s.charCodeAt(e)) && !'()<>[]{}/%'.includes(s[e])) e += 1;
    const w = s.slice(i, e);
    if (/^[0-9.+-]*obj$/.test(w) && !open.length) { own = true; first = true; ready = false; i = e; continue; }
    if (ready && w === 'stream') {
      let p = i + 6;
      if (s[p] === '\r') p += 1;
      if (s[p] === '\n') p += 1;
      const q = s.indexOf('endstream', p);
      if (q < 0) no('BROKEN');
      const d = unhash(s.slice(dictAt, i));
      out.push(s.slice(start, i)); start = q + 9;
      const has = (x) => new RegExp(`/${x}(?![^\\0\\t\\n\\f\\r ()<>\\[\\]{}/%])`).test(d);
      if (has('ObjStm') || (has('N') && has('First'))) packed.push([d, has, b.subarray(p, q)]);
      else step(p, q);
      own = false; ready = false; i = q + 9; continue;
    }
    if (first) first = false;
    ready = false;
    if (w === 'endobj') own = false;
    i = e;
  }
  out.push(s.slice(start));
  names(out.join(' '));
  let left = MAX_UNPACKED;
  for (const [d, has, data] of packed) {
    if (has('DecodeParms') || has('DP') || /[(%]/.test(d) || d.split('/Filter').length > 2) no('BROKEN');
    const flate = /\/Filter\s*(\[\s*\/FlateDecode\s*\]|\/FlateDecode(?![A-Za-z0-9]))/.test(d);
    if ((!flate && has('Filter')) || has('F')) no('BROKEN');
    let o = data;
    if (flate) { try { o = inflateSync(data, { maxOutputLength: Math.max(left, 1) }); } catch { no('BROKEN'); } }
    left -= o.length;
    if (left < 0) no('BROKEN');
    names(o.toString('latin1'));
  }
  if (hidden) no('RISKY');
}

// ---------------------------------------------------------------- Word: the zip (rule 2)
export function unzip(b) {
  const bad = () => no('BROKEN');
  const end = b.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (end < 0 || end + 22 + b.readUInt16LE(end + 20) !== b.length) bad();
  const count = b.readUInt16LE(end + 10); const size = b.readUInt32LE(end + 12); const at = b.readUInt32LE(end + 16);
  if (b.readUInt16LE(end + 4) || b.readUInt16LE(end + 6) || b.readUInt16LE(end + 8) !== count || at + size !== end || count > 2000) bad();
  if (b.includes(Buffer.from('PK\x06\x07', 'latin1')) || at === 0xffffffff) bad();
  const parts = new Map(); const seen = new Set();
  let p = at; let total = 0; let first = at;
  for (let k = 0; k < count; k += 1) {
    if (p + 46 > end || b.readUInt32LE(p) !== 0x02014b50) bad();
    const flags = b.readUInt16LE(p + 8); const method = b.readUInt16LE(p + 10);
    const packed = b.readUInt32LE(p + 20); const full = b.readUInt32LE(p + 24);
    const nl = b.readUInt16LE(p + 28); const xl = b.readUInt16LE(p + 30); const cl = b.readUInt16LE(p + 32); const h = b.readUInt32LE(p + 42);
    const raw = b.subarray(p + 46, p + 46 + nl); const name = raw.toString('utf8');
    if ([packed, full, h].includes(0xffffffff)) bad();
    for (let x = p + 46 + nl; x + 4 <= p + 46 + nl + xl; x += 4 + b.readUInt16LE(x + 2)) if (b.readUInt16LE(x) === 1) bad();
    p += 46 + nl + xl + cl;
    if ((flags & 0x2041) || (method !== 0 && method !== 8)) bad();
    if (!name || name.split('/').includes('..') || name.includes('\\') || name.startsWith('/') || name.includes('\0')) bad();
    if (seen.has(name.toLowerCase())) bad();
    seen.add(name.toLowerCase());
    first = Math.min(first, h);
    if (h + 30 > at || b.readUInt32LE(h) !== 0x04034b50) bad();
    const lf = b.readUInt16LE(h + 6); const lnl = b.readUInt16LE(h + 26); const from = h + 30 + lnl + b.readUInt16LE(h + 28);
    if ((lf & 0x2041) || b.readUInt16LE(h + 8) !== method || !b.subarray(h + 30, h + 30 + lnl).equals(raw) || from + packed > at) bad();
    const lp = b.readUInt32LE(h + 18); const lu = b.readUInt32LE(h + 22);
    if (!(lf & 8) || lp || lu) { if (lp !== packed || lu !== full) bad(); }
    total += full;
    if (total > MAX_UNPACKED) bad();
    if (name.endsWith('/')) { if (full) bad(); continue; }
    let data = b.subarray(from, from + packed);
    if (method === 8) { try { data = inflateRawSync(data, { maxOutputLength: full + 1 }); } catch { bad(); } }
    if (data.length !== full) bad();
    parts.set(name, data);
  }
  if (p !== end || first !== 0) bad();
  return parts;
}

// ---------------------------------------------------------------- Word: XML (rule 6)
const LETTERS = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (t) => {
  if (/&(?!(?:#[0-9]{1,9}|#x[0-9a-fA-F]{1,8}|amp|lt|gt|quot|apos);)/.test(t)) no('BROKEN');
  return t.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (_m, e) => {
    if (e[0] !== '#') return LETTERS[e];
    const c = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    if (c > 0x10ffff || (c < 32 && c !== 9 && c !== 10 && c !== 13) || (c >= 0xd800 && c < 0xe000)) no('BROKEN');
    return String.fromCodePoint(c);
  });
};
const local = (n) => n.slice(n.indexOf(':') + 1);
/** Reads one part: [kind, local name or text, attributes as [full name, value], namespace, full name]. Comments are given only on request. */
export function* xml(raw, comments = false) {
  let t;
  try { t = new TextDecoder('utf-8', { fatal: true }).decode(raw); } catch { no('BROKEN'); }
  if (t.includes('\0')) no('BROKEN');
  let i = 0;
  const d = /^<\?xml\s[^>]*\?>/.exec(t);
  if (d) {
    const e = /encoding\s*=\s*["']([^"']*)/.exec(d[0]);
    if (e && !/^(utf-?8|us-ascii)$/i.test(e[1])) no('BROKEN');
    i = d[0].length;
  }
  if (/<!DOCTYPE|<!ENTITY|<!\[CDATA\[/i.test(t) ) no('RISKY');
  const stack = []; const spaces = [{}]; let roots = 0;
  const TAG = /<(\/?)([^\s<>/=&'"]+)((?:\s+[^\s=<>/&'"]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/y;
  while (i < t.length) {
    if (t[i] !== '<') {
      let e = t.indexOf('<', i);
      if (e < 0) e = t.length;
      const x = plain(t.slice(i, e));
      if (!stack.length && x.trim()) no('BROKEN');
      yield ['t', x, null];
      i = e; continue;
    }
    if (t.startsWith('<!--', i)) { const e = t.indexOf('-->', i + 4); if (e < 0) no('BROKEN'); i = e + 3; if (comments) yield ['c', '', null]; continue; }
    if (t[i + 1] === '?') no('RISKY');
    TAG.lastIndex = i;
    let m;
    try { m = TAG.exec(t); } catch { no('BROKEN'); }
    if (!m) no('BROKEN');
    i = TAG.lastIndex;
    if (m[1]) { if (stack.pop() !== m[2] || m[3]) no('BROKEN'); spaces.pop(); yield ['e', local(m[2]), null]; continue; }
    if (!stack.length && (roots += 1) > 1) no('BROKEN');
    const a = []; const had = new Set();
    for (const x of m[3].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) { if (had.has(x[1])) no('BROKEN'); had.add(x[1]); a.push([x[1], plain(x[2] ?? x[3])]); }
    const mine = a.filter(([n]) => /^xmlns(:|$)/.test(n)); const known = mine.length ? { ...spaces.at(-1) } : spaces.at(-1);
    for (const [n, v] of mine) known[n.slice(6)] = v;
    yield ['s', local(m[2]), a, known[m[2].includes(':') ? m[2].split(':')[0] : ''] ?? '', m[2]];
    if (m[4]) yield ['e', local(m[2]), null]; else { stack.push(m[2]); spaces.push(known); }
  }
  if (stack.length || !roots) no('BROKEN');
}
const attr = (a, name) => a.find(([n]) => local(n).toLowerCase() === name.toLowerCase())?.[1] ?? '';

// ---------------------------------------------------------------- Word: rules 3 to 10
const PICTURE = /^(png|jpe?g|gif|bmp|tiff?|emf|wmf|svg|wdp)$/;
const FIELDS = new Set('PAGE NUMPAGES SECTION SECTIONPAGES PAGEREF REF NOTEREF STYLEREF SEQ TOC TC XE INDEX HYPERLINK DATE TIME CREATEDATE SAVEDATE PRINTDATE AUTHOR TITLE SUBJECT FILENAME DOCPROPERTY SYMBOL LISTNUM FORMTEXT FORMCHECKBOX FORMDROPDOWN CITATION BIBLIOGRAPHY'.split(' '));
const ELEMENTS = new Set(['altchunk', 'subdoc', 'object', 'control', 'attachedtemplate', 'mailmerge', 'webvideopr']);
const LINK_TYPES = /(vbaProject|oleObject|control|aFChunk|webextension|attachedTemplate|subDocument|frame|mailMerge)/i;
/** One value under one name: a second one, in another case or under a prefix, is what a reader would skip and we would read. */
const once = (a, ...names) => { for (const n of names) { const all = a.filter(([x]) => local(x).toLowerCase() === n.toLowerCase() && !x.startsWith('xmlns:')); if (all.length > 1 || (all.length && all[0][0] !== n)) no('RISKY'); } };
const PLAIN = new Set('document body hdr ftr footnotes footnote endnotes endnote comments comment tbl tr tc p r hyperlink ins sdt sdtcontent smarttag fldsimple fldchar instrtext delinstrtext'.split(' '));
const okAddress = (u) => /^(https?:|mailto:|tel:)/i.test(u);
const bare = (v) => v.replace(/\s/g, '').toLowerCase();

// ---------------------------------------------------------------- Word: drawings (NH-513)
/** What a drawing may hold, in the SVG namespace or in none, spelled exactly. Anything else is refused. */
const SVG_NAMES = new Set(('svg g defs symbol use switch a view title desc metadata style path rect circle ellipse line polyline polygon text tspan tref textPath image marker pattern clipPath mask '
  + 'linearGradient radialGradient stop filter feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting feDisplacementMap feDistantLight feDropShadow feFlood '
  + 'feFuncA feFuncB feFuncG feFuncR feGaussianBlur feImage feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence '
  + 'font font-face font-face-name font-face-src glyph missing-glyph hkern vkern flowRoot flowRegion flowPara flowSpan').split(' '));
/** Where drawing programs keep their own notes: any element of these is let through. */
const NOTE_SPACES = new Set([
  'http://www.inkscape.org/namespaces/inkscape', 'http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd', 'http://www.w3.org/1999/02/22-rdf-syntax-ns#', 'http://purl.org/dc/elements/1.1/',
  'http://creativecommons.org/ns#', 'http://web.resource.org/cc/', 'http://www.bohemiancoding.com/sketch/ns', 'http://schemas.microsoft.com/visio/2003/SVGExtensions/',
]);
/** What may stand after `url(`: white space, one quote, then a place in the drawing or picture data. */
const URL_INSIDE = /[\t\n\f\r ]*(?:["'][\t\n\f\r ]*)?(?:#|data:image\/)/iy;

/** Text code or a squeezed file under a picture's ending: what a drawing program could open as a drawing. */
function holdsCode(b) {
  if (b[0] === 0x1f && b[1] === 0x8b) return true;
  let i = 0;
  for (;;) {
    const c = b[i];
    if (c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32) i += 1;
    else if (c === 0xef && b[i + 1] === 0xbb && b[i + 2] === 0xbf) i += 3;
    else if ((c === 0xff && b[i + 1] === 0xfe) || (c === 0xfe && b[i + 1] === 0xff)) i += 2;
    else return c === 0x3c;
  }
}

/** Is the outermost element an `svg`, under any prefix? */
function isDrawing(raw) {
  for (const [k, n] of xml(raw)) if (k === 's') return n.toLowerCase() === 'svg';
  return false;
}

function field(code) {
  const first = (code.trim().split(/\s/)[0] ?? '').split('\\')[0].toUpperCase();
  if (!FIELDS.has(first)) no('RISKY');
  if (first !== 'HYPERLINK') return;
  const rest = code.trim().slice(9);
  const pieces = rest.match(/\\\S|"[^"]*"|[^\s"\\]+/g) ?? [];
  let named = false;
  for (let i = 0; i < pieces.length; i += 1) {
    const x = pieces[i];
    if (x[0] === '\\') { if (/[lot]/i.test(x[1])) { i += 1; if (/l/i.test(x[1]) && /[^"\s]/.test(pieces[i] ?? '')) named = true; } else if (!/[mnh*]/i.test(x[1])) no('RISKY'); continue; }
    if (!okAddress(x.replace(/"/g, '').trim())) no('RISKY');
    named = true;
  }
  if (!named) no('RISKY'); // the address would come from somewhere else
}

// NH-516: nothing looks inside a font or a printer settings part, so it may be reached only as what its name says.
/** The elements that may name a link to one, by the link's kind. */
const SEALED_USERS = { font: ['embedRegular', 'embedBold', 'embedItalic', 'embedBoldItalic'], printersettings: ['printerSettings'] };
/** What a target counts as. Read the widest way: %xx once, control signs dropped, every piece judged, stray signs after an ending passed over. */
function sealedKinds(target) {
  const read = target.replace(/%([0-9a-f]{2})/gi, (_m, h) => String.fromCharCode(parseInt(h, 16))).replace(/\p{Cc}/gu, '').toLowerCase();
  const found = new Set();
  for (const [piece] of read.matchAll(/[^/\\?#]+/g)) { // one piece at a time: a very long target makes no very long list
    let n = piece.length;
    while (n && !/[a-z0-9]/.test(piece[n - 1])) n -= 1;
    const end = /\.(odttf|ttf|bin)$/.exec(piece.slice(0, n))?.[1];
    if (end) found.add(end === 'bin' ? 'printersettings' : 'font');
  }
  return [...found];
}

const relsOf = (part) => { const i = part.lastIndexOf('/') + 1; return `${part.slice(0, i)}_rels/${part.slice(i)}.rels`; };
const pathOf = (from, target) => {
  const out = target.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const x of target.replace(/^\//, '').split('/')) { if (x === '..') out.pop(); else if (x !== '.') out.push(x); }
  return out.join('/').toLowerCase();
};
function links(raw) {
  const all = []; const ids = new Set();
  for (const [k, n, a] of xml(raw)) {
    if (k !== 's' || n !== 'Relationship') continue;
    once(a, 'Id', 'Type', 'Target', 'TargetMode');
    const l = { id: bare(attr(a, 'Id')), type: attr(a, 'Type').trim(), target: attr(a, 'Target').trim(), out: bare(attr(a, 'TargetMode')) === 'external' };
    if (ids.has(l.id)) no('RISKY');
    ids.add(l.id);
    const last = l.type.split('/').at(-1);
    if (LINK_TYPES.test(last) || /^package$/i.test(last)) no('RISKY');
    if (!l.out && /^[a-z][a-z0-9+.-]*:|^\/\/|\\/i.test(l.target)) no('RISKY');
    if (l.out && !(/^hyperlink$/i.test(last) && okAddress(l.target))) no('RISKY');
    const reached = l.out ? [] : sealedKinds(l.target);
    if (reached.some((k) => k !== last.toLowerCase())) no('RISKY'); // NH-516: a font only as a font, printer settings only as printer settings
    l.sealed = reached[0];
    all.push(l);
  }
  return all;
}

/** Checks a Word file and gives { main, footnotes, endnotes } as bytes. */
export function checkWord(b) {
  const parts = unzip(b);
  const byLow = new Map([...parts].map(([n, d]) => [n.toLowerCase(), d]));
  const ct = parts.get('[Content_Types].xml');
  if (!ct) no('BROKEN');
  const kinds = new Map(); const own = new Map();
  for (const [k, n, a] of xml(ct)) {
    if (k !== 's') continue;
    once(a, 'ContentType', 'PartName', 'Extension');
    const type = attr(a, 'ContentType').trim();
    if (/macroEnabled|vbaProject|activeX|oleObject|webextension/i.test(type)) no('RISKY');
    if (n === 'Default') kinds.set(attr(a, 'Extension').toLowerCase(), type.toLowerCase());
    if (n === 'Override') own.set(attr(a, 'PartName').replace(/^\//, '').toLowerCase(), type.toLowerCase());
  }
  // A drawing (SVG) may not fetch or run anything (NH-463 S-1, NH-513). It holds only the elements listed above, and nothing but text in a <style>.
  // No @import and no image-set( anywhere in it, and every url( leads to a place in the drawing or to picture data.
  // In a style (a <style> element or a style value) a backslash is refused: CSS can spell a name with it.
  const cssOk = (text, style) => {
    if (/@\s*import/i.test(text) || /image-set\s*\(/i.test(text) || (style && /\\/.test(text))) no('RISKY');
    for (const m of text.matchAll(/url\s*\(/gi)) { URL_INSIDE.lastIndex = m.index + m[0].length; if (!URL_INSIDE.test(text)) no('RISKY'); }
  };
  for (const [name, data] of parts) {
    if (name === '[Content_Types].xml') continue;
    const low = name.toLowerCase();
    const end = /\.([^./]+)$/.exec(low)?.[1] ?? '';
    const type = own.get(low) ?? kinds.get(end) ?? '';
    if (type.includes('svg') && end !== 'svg') no('RISKY');
    if (type.startsWith('image/') && !PICTURE.test(end)) no('RISKY'); // NH-516: only a picture's ending may be typed a picture
    if (end === 'rels' && name.includes('%')) no('RISKY'); // NH-516: we would not connect it to its document, another reader might
    if (/^word\/printersettings\/[^/]+\.bin$/.test(low)) { if (!type.includes('printersettings')) no('RISKY'); continue; }
    if (PICTURE.test(end)) { if (!type.startsWith('image/')) no('RISKY'); if (end !== 'svg') { if (holdsCode(data)) no('RISKY'); continue; } } else if (/^(odttf|ttf)$/.test(end)) { if (!/font/.test(type)) no('RISKY'); continue; } else if (end !== 'xml' && end !== 'rels') no('RISKY');
    else if (!/(\/|\+)xml$/.test(type)) no('RISKY');
    if (end !== 'svg' && isDrawing(data)) no('RISKY');
    if (end === 'rels') { links(data); continue; }
    const rels = byLow.get(relsOf(low));
    const linked = rels ? links(rels) : [];
    const outside = new Set(linked.filter((l) => l.out).map((l) => l.id));
    const sealed = new Map(linked.filter((l) => l.sealed).map((l) => [l.id, l.sealed])); // NH-516
    let styleText = '';
    const open = []; const inside = []; const full = []; const odd = []; let count = 0;
    for (const [k, n, a, whole, name] of xml(data, end === 'svg')) {
      if (k === 'c') { if (inside.at(-1) === 'style') no('RISKY'); continue; }
      const l = n.toLowerCase();
      if (k === 'e') { if (inside.pop() === 'style' && end === 'svg') { cssOk(styleText, true); styleText = ''; } full.pop(); odd.pop(); continue; }
      if (k === 't') {
        if (end === 'svg') { if (inside.at(-1) === 'style') styleText += n; else cssOk(n, false); }
        if (!/^(instrtext|delinstrtext)$/.test(inside.at(-1) ?? '')) continue;
        if (!open.length || !open.at(-1).code) { if (n.trim()) no('RISKY'); continue; }
        if (open.at(-1).at !== odd.filter(Boolean).join()) no('RISKY');
        open.at(-1).text += n; continue;
      }
      // A drawing: nothing inside a <style>, only listed elements, and a program's notes only under a namespace of their own.
      const isNote = end === 'svg' && NOTE_SPACES.has(whole);
      if (end === 'svg') {
        if (inside.at(-1) === 'style') no('RISKY');
        const listed = (whole === 'http://www.w3.org/2000/svg' || (whole === '' && !name.includes(':'))) && SVG_NAMES.has(n);
        if (!isNote && !listed) no('RISKY');
      }
      inside.push(l); full.push(whole); odd.push(PLAIN.has(l) && whole === full[0] ? 0 : count += 1);
      if (/^(fldsimple|fldchar|instrtext|delinstrtext)$/.test(l) && !['fldSimple', 'fldChar', 'instrText', 'delInstrText'].includes(n)) no('RISKY');
      if (/^fld(simple|char)$/.test(l) && a.filter(([x]) => /^(.*:)?(instr|fldCharType)$/i.test(x)).length !== 1) no('RISKY');
      if (ELEMENTS.has(l)) no('RISKY');
      for (const [full, v] of a) {
        if (/^xmlns(:|$)/.test(full)) continue;
        if (end === 'svg') {
          cssOk(v, local(full).toLowerCase() === 'style');
          if (local(full) === 'base') no('RISKY'); // it moves where "#a" leads
          if (!isNote && !full.includes(':') && (/^on/i.test(full) || (v.includes('\\') && !/^(id$|class$|data-|aria-)/.test(full)))) no('RISKY');
        }
        if (outside.has(bare(v)) && !['hyperlink', 'hlinkclick', 'hlinkhover'].includes(l)) no('RISKY');
        const kind = sealed.get(bare(v));
        if (kind && !SEALED_USERS[kind].includes(n)) no('RISKY'); // NH-516: a picture may not name a link that leads to one
        const x = local(full).toLowerCase();
        if (!['src', 'althref', 'href'].includes(x) || !v.trim()) continue;
        if (end === 'svg' && /^(#|data:image\/)/i.test(v.trim())) continue;
        if (x === 'href' && okAddress(v.trim()) && !['imagedata', 'fill', 'stroke', 'background', 'frame', 'movie', 'image'].includes(l) && end !== 'svg') continue;
        no('RISKY');
      }
      if (l === 'fldsimple') field(attr(a, 'instr'));
      if (l === 'fldchar') {
        const t = attr(a, 'fldCharType').trim();
        if (t === 'begin') { const o = open.at(-1); if (o?.code && !/\S+\s/.test(o.text.trimStart())) no('RISKY'); open.push({ code: true, text: '', at: odd.filter(Boolean).join() }); } else if (t === 'separate' || t === 'end') {
          const o = open.at(-1);
          if (!o) no('RISKY');
          if (o.code) { field(o.text); o.code = false; }
          if (t === 'end') open.pop();
        } else no('RISKY');
      }
    }
    if (open.length) no('RISKY');
  }
  const top = parts.get('_rels/.rels');
  if (!top) no('BROKEN');
  const mains = links(top).filter((l) => /\/officeDocument$/i.test(l.type));
  if (mains.length !== 1 || mains[0].out) no('BROKEN');
  const main = pathOf('', mains[0].target);
  if (!byLow.has(main) || (own.get(main) ?? kinds.get(main.split('.').at(-1))) !== 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml') no('BROKEN');
  const mine = byLow.has(relsOf(main)) ? links(byLow.get(relsOf(main))) : [];
  const note = (kind) => { const l = mine.find((x) => x.type.toLowerCase().endsWith(`/${kind}`)); return l ? byLow.get(pathOf(main, l.target)) : undefined; };
  return [byLow.get(main), note('footnotes'), note('endnotes')].filter(Boolean);
}

/** The words a Word file shows: no deleted text, no comments. */
export function wordWords(list) {
  const out = [];
  for (const raw of list) {
    const inside = [];
    for (const [k, n, a] of xml(raw)) {
      if (k === 's') { inside.push(n); if (n === 'tab' && !inside.includes('pPr')) out.push('\t'); if (n === 'br' || n === 'cr') out.push('\n'); void a; } else if (k === 'e') { inside.pop(); if (n === 'p') out.push('\n'); } else if (inside.at(-1) === 't' && !inside.includes('del') && !inside.includes('moveFrom')) out.push(n);
    }
    out.push('\n');
  }
  return out.join('');
}

// ---------------------------------------------------------------- the words
export const MAX_WORDS = 3_145_728;
export const cleanWords = (t) => t.replace(/[\0-\x08\x0b-\x1f\x7f-\x9f]/g, ' ');
export const countOf = (t) => (t.match(/[\p{L}\p{N}]/gu) ?? []).length;

/** Numbered parts of 90,000 to 100,000 bytes, cut at a space where there is one and never inside a letter. */
export function partsOf(text, paged) {
  const b = Buffer.from(text, 'utf8');
  const parts = [];
  let at = 0; let page = 1;
  while (at < b.length) {
    let end = Math.min(at + 100_000, b.length);
    if (end < b.length) {
      let cut = end;
      while (cut > at + 90_000 && ![9, 10, 12, 32].includes(b[cut - 1])) cut -= 1;
      if (cut > at + 90_000) end = cut; else while ((b[end] & 0xc0) === 0x80) end -= 1;
    }
    const words = b.subarray(at, end).toString('utf8');
    const lead = /^\s*/.exec(words)[0];
    parts.push({ part: parts.length + 1, words, ...(paged ? { first_page: page + (lead.split('\f').length - 1) } : {}) });
    page += words.split('\f').length - 1;
    at = end;
  }
  return parts;
}
