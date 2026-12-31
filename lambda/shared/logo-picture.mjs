/**
 * NH-393 (MT-07): the company logo picture check.
 * Kind by contents, size by bytes, picture size from the header before decoding, PNG unpacking capped by our own code before
 * pngjs runs (pngjs does not cap interlaced pictures), decode with the decoders' own limits, then re-drawn into two clean PNGs.
 * Imports only pngjs, jpeg-js and node: built-ins.
 */
import { inflateSync } from 'node:zlib';
import pngjs from 'pngjs';
import jpeg from 'jpeg-js';

const { PNG } = pngjs;

export const MAX_BYTES = 1048576;
export const MAX_SIDE = 4000;
export const MAX_PIXELS = 16000000;
export const BOXES = { header: { width: 324, height: 52 }, large: { width: 436, height: 68 } };

export const WORDS = {
  kind: 'This is not a PNG or JPG file. Choose a PNG or JPG.',
  pixels: 'This picture is too large. Choose one up to 4000 by 4000 pixels.',
  unreadable: 'This picture could not be read. Choose another file.',
};
export const tooBig = (bytes) => `This file is ${(Math.ceil((bytes / MAX_BYTES) * 10) / 10).toFixed(1)} MB. Choose a file up to 1 MB.`;

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const refuse = (words) => ({ ok: false, words });

export function kindOf(bytes) {
  if (bytes.length >= 8 && PNG_SIG.every((b, i) => bytes[i] === b)) return 'png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  return null;
}

export const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
export const DEPTHS = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };

/** Walks the chunks: the header and every IDAT joined. null when it cannot be read. */
export function pngParts(bytes) {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
  let at = 8;
  let header = null;
  const idat = [];
  let ended = false;
  while (at + 8 <= buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString('latin1', at + 4, at + 8);
    if (at + 12 + len > buf.length) return null;
    const data = buf.subarray(at + 8, at + 8 + len);
    if (!header) {
      if (type !== 'IHDR' || len !== 13) return null;
      header = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), depth: data[8], colour: data[9], interlace: data[12] };
    } else if (type === 'IHDR') return null; // a second header: pngjs would use the last one, so the checks above would not hold
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') { ended = true; break; }
    at += 12 + len;
  }
  if (!header || !ended || idat.length === 0) return header ? { header, idat: null } : null;
  return { header, idat: Buffer.concat(idat) };
}

const rowBytes = (w, depth, channels) => Math.ceil((w * depth * channels) / 8);
const PASSES = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

export function expectedUnpacked({ width, height, depth, colour, interlace }) {
  const ch = CHANNELS[colour];
  if (interlace === 0) return (1 + rowBytes(width, depth, ch)) * height;
  let sum = 0;
  for (const [x0, y0, dx, dy] of PASSES) {
    const pw = width > x0 ? Math.ceil((width - x0) / dx) : 0;
    const ph = height > y0 ? Math.ceil((height - y0) / dy) : 0;
    if (pw && ph) sum += (1 + rowBytes(pw, depth, ch)) * ph;
  }
  return sum;
}

function jpegSize(bytes) {
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const m = bytes[at + 1];
    if (m === 0xff) { at += 1; continue; }
    if ((m >= 0xd0 && m <= 0xd7) || m === 0x01) { at += 2; continue; }
    if (m === 0xd9 || m === 0xda) return null;
    const len = (bytes[at + 2] << 8) | bytes[at + 3];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (at + 9 > bytes.length) return null;
      return { height: (bytes[at + 5] << 8) | bytes[at + 6], width: (bytes[at + 7] << 8) | bytes[at + 8] };
    }
    at += 2 + len;
  }
  return null;
}

const sizeOk = (w, h) => w >= 1 && h >= 1 && w <= MAX_SIDE && h <= MAX_SIDE && w * h <= MAX_PIXELS;

/** The whole check. Returns { ok: true, width, height, rgba } or { ok: false, words }. */
export function checkPicture(bytes) {
  if (bytes.length < 1 || bytes.length > MAX_BYTES) return refuse(tooBig(bytes.length));
  const kind = kindOf(bytes);
  if (!kind) return refuse(WORDS.kind);
  if (kind === 'png') {
    const parts = pngParts(bytes);
    if (!parts) return refuse(WORDS.unreadable);
    const h = parts.header;
    if (!sizeOk(h.width, h.height)) return refuse(h.width >= 1 && h.height >= 1 ? WORDS.pixels : WORDS.unreadable);
    if (!CHANNELS[h.colour] || !DEPTHS[h.colour].includes(h.depth) || (h.interlace !== 0 && h.interlace !== 1) || !parts.idat) return refuse(WORDS.unreadable);
    const expected = expectedUnpacked(h);
    let out;
    try { out = inflateSync(parts.idat, { maxOutputLength: expected }); } catch { return refuse(WORDS.unreadable); }
    if (out.length !== expected) return refuse(WORDS.unreadable);
    let png;
    try { png = PNG.sync.read(Buffer.from(bytes)); } catch { return refuse(WORDS.unreadable); }
    if (png.width !== h.width || png.height !== h.height) return refuse(WORDS.unreadable);
    return { ok: true, width: png.width, height: png.height, rgba: png.data };
  }
  const size = jpegSize(bytes);
  if (!size) return refuse(WORDS.unreadable);
  if (!sizeOk(size.width, size.height)) return refuse(size.width >= 1 && size.height >= 1 ? WORDS.pixels : WORDS.unreadable);
  let img;
  try { img = jpeg.decode(Buffer.from(bytes), { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 16, maxMemoryUsageInMB: 256 }); } catch { return refuse(WORDS.unreadable); }
  if (img.width !== size.width || img.height !== size.height) return refuse(WORDS.unreadable);
  return { ok: true, width: img.width, height: img.height, rgba: img.data };
}

/** Area averaging, premultiplied alpha, one axis at a time. */
function shrink(src, sw, sh, dw, dh) {
  const mid = new Float64Array(dw * sh * 4);
  const sx = sw / dw;
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < dw; x++) {
      const a = x * sx; const b = a + sx;
      let r = 0, g = 0, bl = 0, al = 0;
      for (let i = Math.floor(a); i < Math.ceil(b); i++) {
        const w = Math.min(b, i + 1) - Math.max(a, i);
        const o = (y * sw + i) * 4;
        const alpha = src[o + 3] / 255;
        r += src[o] * alpha * w; g += src[o + 1] * alpha * w; bl += src[o + 2] * alpha * w; al += src[o + 3] * w;
      }
      const o = (y * dw + x) * 4;
      mid[o] = r / sx; mid[o + 1] = g / sx; mid[o + 2] = bl / sx; mid[o + 3] = al / sx;
    }
  }
  const out = Buffer.alloc(dw * dh * 4);
  const sy = sh / dh;
  for (let x = 0; x < dw; x++) {
    for (let y = 0; y < dh; y++) {
      const a = y * sy; const b = a + sy;
      let r = 0, g = 0, bl = 0, al = 0;
      for (let j = Math.floor(a); j < Math.ceil(b); j++) {
        const w = Math.min(b, j + 1) - Math.max(a, j);
        const o = (j * dw + x) * 4;
        r += mid[o] * w; g += mid[o + 1] * w; bl += mid[o + 2] * w; al += mid[o + 3] * w;
      }
      const o = (y * dw + x) * 4;
      const A = al / sy;
      const k = A > 0 ? 255 / A : 0;
      out[o] = Math.round(Math.min(255, (r / sy) * k)); out[o + 1] = Math.round(Math.min(255, (g / sy) * k));
      out[o + 2] = Math.round(Math.min(255, (bl / sy) * k)); out[o + 3] = Math.round(Math.min(255, A));
    }
  }
  return out;
}

/** One clean PNG that fits the box, never larger than the original, the shape kept. */
export function redraw(pic, box) {
  const scale = Math.min(1, box.width / pic.width, box.height / pic.height);
  const w = Math.max(1, Math.round(pic.width * scale));
  const h = Math.max(1, Math.round(pic.height * scale));
  const png = new PNG({ width: w, height: h });
  png.data = shrink(pic.rgba, pic.width, pic.height, w, h);
  return PNG.sync.write(png);
}
