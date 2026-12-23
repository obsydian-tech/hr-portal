// Child lock onb-22.15 (NH-449 step A, 23 Dec 2026).
// onb-22 AC-10 pins lambda/cognitoPostAuth/index.mjs: the pinned file, or exactly NH-368's version (onb-22.13). NH-449 step A adds nothing to that
// file but log fields and one early return (every skip names its reason; the sub leaves "Post sign-in skipped"): its exact diff from NH-368's
// version is in allow/nh-449.json (the pins check holds the builder to it character for character). The file may also be exactly NH-449 step A's
// version, judged here as text with the same rule as onb-22.13: whitespace normalised, then the hash of the whole result. Any other edit still fails.
import { createHash } from 'node:crypto';
import { normalise } from '../nh-368/sign-in-link-only';

/** The sha256 of the sign-in file as NH-368 left it plus allow/nh-449.json's diff, after normalise(). */
export const NH449_SIGN_IN_NORMALISED_SHA = 'ec9dd663556820878a2ddc5b4dc1741d1d2f920a2424c92efd9b94f50a5e5d4c';

/** True when `src` is exactly NH-449 step A's version of lambda/cognitoPostAuth/index.mjs (whitespace aside). */
export const isNh449SignIn = (src: string): boolean => createHash('sha256').update(normalise(src), 'utf8').digest('hex') === NH449_SIGN_IN_NORMALISED_SHA;
