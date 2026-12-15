/**
 * NH-392 (MT-06): what the server answers for the colours the tests use. The values are worked out by the spec's rule (the colour part's
 * own maths, support for them is the server's lambda/shared/brand-colour.mjs) and are checked against the real server file in nh-392
 * AC-1 and AC-3, so the page tests' stand-in can never drift from the server.
 */
export type Side = Record<string, string>;
export type Shades = { use: 'everywhere' | 'header'; light: Side; dark: Side };

export const TEAL = '00668D'; // Mokoena-style blue: 6.3 to 1 on white, used everywhere
export const YELLOW = 'F2B705'; // 1.8 to 1 on white: header only
export const SHADES: Record<string, Shades> = {
  [TEAL]: {
    use: 'everywhere',
    light: { header: '00668D', header_text: 'FFFFFF', bold: '00668D', hovered: '00435E', pressed: '042D40' },
    dark: { header: '3B8DB6', header_text: '1B1640', bold: '3B8DB6', hovered: '55A6D0', pressed: '6CBCE7' },
  },
  [YELLOW]: {
    use: 'header',
    light: { header: 'F2B705', header_text: '1B1640' },
    dark: { header: 'F2B705', header_text: '1B1640' },
  },
};
// The search the colour part offers for the yellow (a darker amber, 4.6 to 1): spec fact 9. Used everywhere.
export const AMBER = '936F0F';
SHADES[AMBER] = {
  use: 'everywhere',
  light: { header: '936F0F', header_text: 'FFFFFF', bold: '936F0F', hovered: '694F0B', pressed: '4F3A05' },
  dark: { header: 'A6812A', header_text: '1B1640', bold: 'A6812A', hovered: 'BF9A46', pressed: 'D6B05D' },
};
export const rgb = (hex: string): string => `rgb(${[0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
/** The standard violet (tokens/colors.css): light bold, dark bold. */
export const VIOLET = { light: rgb('5B4BD6'), dark: rgb('9D9FFF') };
