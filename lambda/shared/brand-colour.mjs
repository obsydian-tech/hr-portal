/**
 * NH-392 (MT-06): the company colour rule on the server. A copy of the maths of pepla-web/src/app/ds/records/colour.ts (the colour
 * part's own), because a Lambda cannot import app TypeScript; nh-392 AC-3 keeps the two equal. Imports nothing at all.
 * The server has the last word: the app sends a hex and nothing else, and the verdict ("everywhere" or "header") and every shade are made here.
 */
const WHITE = 'FFFFFF';
const DARK_SURFACE = '1B1640';
const INK = '1B1640';
const MINT = '2BB3A3';
const DANGER = 'AD093E';

const parse = (hex) => { const h = hex.replace('#', ''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255); };
const toHex = (c) => c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

export function luminance(hex) { const [r, g, b] = parse(hex).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }
export function contrast(a, b) { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }
/** Rounded down to one decimal, so 4.49 never reads as 4.5. */
export const ratioWords = (r) => (Math.floor(r * 10) / 10).toFixed(1);

export function toOklch(hex) {
  const [r, g, b] = parse(hex).map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: L, c: Math.hypot(A, B), h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360 };
}

function fromOklch({ l: L, c, h }) {
  const A = c * Math.cos((h * Math.PI) / 180);
  const B = c * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}

/** Back to hex, lowering chroma only if the colour is outside sRGB. */
function inGamut(o) {
  let c = o.c;
  for (;;) {
    const rgb = fromOklch({ ...o, c });
    if (rgb.every((v) => v >= -0.0001 && v <= 1.0001) || c <= 0) return toHex(rgb.map(gam));
    c = Math.max(0, c - 0.005);
  }
}

/** Keep the hue; step lightness (down for white, up for a dark surface) until the ratio reaches `min`. */
export function nearestPassing(hex, against, min = 4.5) {
  const o = toOklch(hex);
  const dir = luminance(against) > 0.5 ? -0.01 : 0.01;
  for (let l = o.l; l >= 0 && l <= 1; l += dir) {
    const out = inGamut({ ...o, l });
    if (contrast(out, against) >= min) return out;
  }
  return dir < 0 ? '000000' : 'FFFFFF';
}

/** Chroma above 0.06 and hue within 25 degrees of `other`'s. */
export function looksLike(hex, other) {
  const a = toOklch(hex);
  const b = toOklch(other);
  const d = Math.abs(a.h - b.h);
  return a.c > 0.06 && Math.min(d, 360 - d) < 25;
}

const shift = (hex, delta) => { const o = toOklch(hex); return inGamut({ ...o, l: Math.min(1, Math.max(0, o.l + delta)) }); };
const textOn = (c) => (contrast(c, WHITE) >= contrast(c, INK) ? WHITE : INK);

/** `hex` is six upper-case hex characters. Answers { hex, use, light, dark }; every value is six upper-case hex characters. */
export function checkColour(hex) {
  const everywhere = contrast(hex, WHITE) >= 4.5 && !looksLike(hex, MINT) && !looksLike(hex, DANGER);
  const darkBold = everywhere ? nearestPassing(hex, DARK_SURFACE) : null;
  const light = { header: hex, header_text: textOn(hex) };
  const dark = { header: darkBold ?? hex, header_text: textOn(darkBold ?? hex) };
  if (everywhere) {
    Object.assign(light, { bold: hex, hovered: shift(hex, -0.12), pressed: shift(hex, -0.2) });
    Object.assign(dark, { bold: darkBold, hovered: shift(darkBold, 0.08), pressed: shift(darkBold, 0.15) });
  }
  return { hex, use: everywhere ? 'everywhere' : 'header', light, dark };
}
