// Child lock onb-22.13 (NH-368, 12 Dec 2026; lock check rounds 1 to 3).
// onb-22 AC-10 pins lambda/cognitoPostAuth/index.mjs by hash. NH-368 adds exactly one thing to it: the step that links a sign-in to its
// person record. Rounds 1 and 2 judged that addition by rules (allowed words, helpers, calls); round 3 showed rules can always be walked
// around (property picks, constructor chains, bind, computed keys). So the addition is pinned as text: the file must be either the pinned
// file, or exactly NH-368's version of it, whose complete text is in cards/nh-368.md (T-368.10), compared after whitespace is normalised
// (every run of spaces and tabs becomes one space, each line is trimmed, blank lines are dropped). The builder copies that text.
import { createHash } from 'node:crypto';

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/** The sha256 of NH-368's sign-in file after normalise(): the text in T-368.10 of cards/nh-368.md. */
export const NH368_SIGN_IN_NORMALISED_SHA = '42d1b5d5feddd80102f8511b8133d3bf0e284326a473a5cf80be6d203a8072d1';

/** Every run of spaces, tabs and carriage returns becomes one space, each line is trimmed, blank lines are dropped. */
export function normalise(src: string): string {
  return src.split('\n').map((l) => l.replace(/[ \t\r]+/g, ' ').trim()).filter((l) => l !== '').join('\n');
}

/** The reasons `src` is neither the pinned file (sha256 `pinned`) nor exactly NH-368's version; empty when it is one of them. */
export function signInLinkOnlyProblems(src: string, pinned: string): string[] {
  if (sha(src) === pinned) return [];
  if (sha(normalise(src)) === NH368_SIGN_IN_NORMALISED_SHA) return [];
  return ['the sign-in file is neither the pinned version nor exactly NH-368\'s version of it (T-368.10 in cards/nh-368.md, whitespace aside)'];
}
