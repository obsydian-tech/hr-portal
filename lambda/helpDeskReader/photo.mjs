/** NH-468 (HD-11): one photo, drawn again from its dots alone. Runs in the separate program only. Any doubt is a refusal. */
import { inflateSync } from 'node:zlib';
import jpeg from 'jpeg-js';
import pngjs from 'pngjs';
import { CHANNELS, DEPTHS, MAX_PIXELS, expectedUnpacked, kindOf, pngParts } from '../shared/logo-picture.mjs';

export { kindOf };
const MAX_SIDE = 16_000;
const MAX_SCANS = 100;
const no = (code) => { const e = new Error(code); e.code = code; throw e; };
function sized(w, h) {
  if (!(w >= 1 && h >= 1)) no('BROKEN');
  if (w > MAX_SIDE || h > MAX_SIDE || w * h > MAX_PIXELS) no('TOO_LARGE');
}

function fromPng(b) {
  const parts = pngParts(b);
  if (!parts) no('BROKEN');
  const h = parts.header;
  sized(h.width, h.height);
  if (!CHANNELS[h.colour] || !DEPTHS[h.colour].includes(h.depth) || ![0, 1].includes(h.interlace) || !parts.idat) no('BROKEN');
  const promised = expectedUnpacked(h);
  if (inflateSync(parts.idat, { maxOutputLength: promised }).length !== promised) no('BROKEN');
  const d = pngjs.PNG.sync.read(b);
  if (d.width !== h.width || d.height !== h.height) no('BROKEN');
  return { width: d.width, height: d.height, data: d.data };
}

/** How the phone says the picture must be turned: one value of the first details block, every place checked, no link followed. */
function turnOf(b) {
  if (b.length < 14 || b.toString('latin1', 0, 6) !== 'Exif\0\0') return 0;
  const t = b.subarray(6);
  const little = t.toString('latin1', 0, 2) === 'II';
  if (!little && t.toString('latin1', 0, 2) !== 'MM') return 1;
  const two = (at) => (little ? t.readUInt16LE(at) : t.readUInt16BE(at));
  const at = little ? t.readUInt32LE(4) : t.readUInt32BE(4);
  if (two(2) !== 42 || at + 2 > t.length) return 1;
  for (let i = 0, n = two(at); i < n; i += 1) {
    const e = at + 2 + i * 12;
    if (e + 12 > t.length) return 1;
    if (two(e) === 0x0112) { const v = two(e + 8); return two(e + 2) === 3 && v >= 1 && v <= 8 ? v : 1; }
  }
  return 1;
}
/** Block by block up to the first end mark. */
function walk(b) {
  let size = null; let scans = 0; let turn = 0;
  for (let at = 2; ;) {
    if (at + 2 > b.length || b[at] !== 0xff) no('BROKEN');
    const m = b[at + 1];
    if (m === 0xff) { at += 1; continue; }
    if (m === 0xd9) break;
    if ((m >= 0xd0 && m <= 0xd7) || m === 0x01) { at += 2; continue; }
    if (at + 4 > b.length) no('BROKEN');
    const long = b.readUInt16BE(at + 2);
    if (long < 2 || at + 2 + long > b.length) no('BROKEN');
    const block = b.subarray(at + 4, at + 2 + long);
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) {
      if (size || block.length < 5) no('BROKEN');
      size = { height: block.readUInt16BE(1), width: block.readUInt16BE(3) };
      sized(size.width, size.height);
    }
    if (m === 0xe1 && !turn) turn = turnOf(block);
    at += 2 + long;
    if (m === 0xda) {
      scans += 1;
      if (scans > MAX_SCANS) no('BROKEN');
      while (at + 1 < b.length && !(b[at] === 0xff && b[at + 1] !== 0 && !(b[at + 1] >= 0xd0 && b[at + 1] <= 0xd7))) at += 1;
    }
  }
  if (!size || !scans) no('BROKEN');
  return { ...size, turn: turn || 1 };
}
function fromJpeg(b) {
  const head = walk(b);
  const d = jpeg.decode(b, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 16, maxMemoryUsageInMB: 512 });
  if (d.width !== head.width || d.height !== head.height) no('BROKEN');
  return turned({ width: d.width, height: d.height, data: d.data }, head.turn);
}
function turned(p, turn) {
  if (turn === 1) return p;
  const { width: w, height: h } = p;
  const from = new Uint32Array(p.data.buffer, p.data.byteOffset, w * h);
  const [nw, nh] = turn > 4 ? [h, w] : [w, h];
  const to = new Uint32Array(w * h);
  const place = { 2: (x, y) => [w - 1 - x, y], 3: (x, y) => [w - 1 - x, h - 1 - y], 4: (x, y) => [x, h - 1 - y], 5: (x, y) => [y, x], 6: (x, y) => [y, h - 1 - x], 7: (x, y) => [w - 1 - y, h - 1 - x], 8: (x, y) => [w - 1 - y, x] }[turn];
  for (let y = 0; y < nh; y += 1) for (let x = 0; x < nw; x += 1) { const [sx, sy] = place(x, y); to[y * nw + x] = from[sy * w + sx]; }
  return { width: nw, height: nh, data: new Uint8Array(to.buffer) };
}

export function drawAgain(b) {
  const { width, height, data } = kindOf(b) === 'png' ? fromPng(b) : fromJpeg(b);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a !== 255) { for (let k = 0; k < 3; k += 1) data[i + k] = Math.round((data[i + k] * a + 255 * (255 - a)) / 255); data[i + 3] = 255; }
  }
  return jpeg.encode({ width, height, data }, 85).data;
}
