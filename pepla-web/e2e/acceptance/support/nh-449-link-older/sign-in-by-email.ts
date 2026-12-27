// Child lock onb-22.16 (NH-449 step B, 27 Dec 2026).
// onb-22 AC-10 pins lambda/cognitoPostAuth/index.mjs: the pinned file, or exactly NH-368's version (onb-22.13), or exactly NH-449 step A's
// (onb-22.15). NH-449 step B adds the second way to find a person, by work email (one import line longer, one import, one linkByEmail function,
// two calls); its exact diff from step A's version is in allow/nh-449-link.json, and nh-449-link.spec.ts judges what it does. The file may also be
// exactly that version, judged as text with the same rule: whitespace normalised, then the hash of the whole result. Any other edit still fails.
import { createHash } from 'node:crypto';
import { normalise } from '../nh-368/sign-in-link-only';

/** The sha256 of the sign-in file as NH-449 step A left it plus allow/nh-449-link.json's diff, after normalise(). */
export const NH449_LINK_SIGN_IN_NORMALISED_SHA = '242240d06d2b3ea436b9f400783c6c8b5a02a445de161bafc1257a19fafd39a0';

/** True when `src` is exactly NH-449 step B's version of lambda/cognitoPostAuth/index.mjs (whitespace aside). */
export const isNh449LinkSignIn = (src: string): boolean => createHash('sha256').update(normalise(src), 'utf8').digest('hex') === NH449_LINK_SIGN_IN_NORMALISED_SHA;
