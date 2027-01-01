/**
 * NH-515: the signs the server refuses and the ones it keeps (spec section 3.1). Each is written by its number, never as the sign itself: some of them turn the text
 * around in the editor of whoever reads this file.
 */
export const at = (code: number): string => String.fromCharCode(code);
export const named = (code: number): string => `U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
/** First, middle and last of each group; U+0085 is a line break to some programs. */
export const NEW_REFUSED = [0x80, 0x85, 0x90, 0x9f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069];
/** Half a picture sign, standing alone. */
export const HALVES = [0xd800, 0xd83d, 0xdbff, 0xdc00, 0xde00, 0xdfff];
export const OLD_REFUSED = [0x00, 0x08, 0x0b, 0x0c, 0x0e, 0x1f, 0x7f];
/** Just outside each group. */
export const NEIGHBOURS = [0x7e, 0xa0, 0x202f, 0x2065, 0x206a, 0xd7ff, 0xe000];
export const LTR = at(0x200e);
export const RTL = at(0x200f);
/** A whole picture sign, and a family of three joined by U+200D. */
export const SMILE = String.fromCodePoint(0x1f600);
export const FAMILY = [0x1f469, 0x1f467, 0x1f466].map((c) => String.fromCodePoint(c)).join(at(0x200d));
/** "Hello" in Arabic and in Hebrew, each with its mark. */
export const ARABIC = `${RTL}${[0x645, 0x631, 0x62d, 0x628, 0x627].map(at).join('')}${RTL}`;
export const HEBREW = `${[0x5e9, 0x5dc, 0x5d5, 0x5dd].map(at).join('')}${LTR}`;
/** A phone number as a phone's contacts hand it over: U+202A before it and U+202C behind it. */
export const [OPEN, CLOSE] = [at(0x202a), at(0x202c)] as const;
export const PHONE = '082 555 0142';
export const PASTED_PHONE = `${OPEN}${PHONE}${CLOSE}`;
