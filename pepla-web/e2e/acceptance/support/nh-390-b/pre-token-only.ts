// Child lock of nh-390-b (NH-390 step B, 13 Dec 2026). onb-22 AC-10 pins lambda/tenantPreToken/index.mjs by hash. Step B changes exactly three lines of it
// (allow/nh-390-b.json declares them): the setting it reads for "no Member row" is SIGN_IN_FALLBACK_TENANT_ID instead of LEGACY_TENANT_ID, in the const and in
// the warning text. As in onb-22.13 (NH-368), the card's version is pinned as text: the file must be the pinned file, or exactly that version, compared
// after whitespace is normalised (every run of spaces and tabs becomes one space, each line is trimmed, blank lines are dropped). The builder copies the diff
// in cards/nh-390-b.md (T-390b.6) and in allow/nh-390-b.json.
import { createHash } from 'node:crypto';

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/** The sha256 of step B's tenantPreToken file after normalise(). */
export const NH390B_PRE_TOKEN_NORMALISED_SHA = 'a5ed7df29b8c9da9efd111042ca8c716622aa099aabbad91a4640124f507d6ae';

/** Every run of spaces, tabs and carriage returns becomes one space, each line is trimmed, blank lines are dropped. */
export function normalise(src: string): string {
  return src.split('\n').map((l) => l.replace(/[ \t\r]+/g, ' ').trim()).filter((l) => l !== '').join('\n');
}

/** The reasons `src` is neither the pinned file (sha256 `pinned`) nor exactly step B's version; empty when it is one of them. */
export function preTokenOnlyProblems(src: string, pinned: string): string[] {
  if (sha(src) === pinned) return [];
  if (sha(normalise(src)) === NH390B_PRE_TOKEN_NORMALISED_SHA) return [];
  return ['the sign-in trigger is neither the pinned version nor exactly NH-390 step B\'s version of it (T-390b.6 in cards/nh-390-b.md, whitespace aside)'];
}
