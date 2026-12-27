import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Child locks of NH-403 (27 Dec 2026) for rec-16, which pins two senders' code and one Terraform block byte for byte to old commits.
 * NH-403 rewrites how those two senders name the company, in the builder's own words, so their index.mjs can't be pinned to a text any
 * more: from NH-403 on (lambda/shared/sender.mjs exists) rec-16 leaves out the text of exactly these two files. What they do is judged by
 * running them: rec-16's own run tests, onb-07, onb-20, onb-21 and nh-403.spec.ts. Every other file and block is pinned as before.
 */
const REPO = resolve(__dirname, '..', '..', '..', '..', '..');
/** True from NH-403's build on. */
export const nh403Built = (): boolean => existsSync(join(REPO, 'lambda', 'shared', 'sender.mjs'));
/** The two senders whose index.mjs NH-403 rewrites and rec-16 pinned. */
export const NH403_REWRITTEN = ['lambda/sendNotificationEmail/index.mjs', 'lambda/notifyHiringManagerOnHire/index.mjs'];
/** File hashes without the rewritten files (before NH-403 is built: unchanged, so the old pin still holds). */
export function withoutNh403Files(hashes: Record<string, string>): Record<string, string> {
  if (!nh403Built()) return hashes;
  return Object.fromEntries(Object.entries(hashes).filter(([f]) => !NH403_REWRITTEN.includes(f)));
}
/**
 * A Terraform file with NH-403's sender setting put back to the text the old commits have, for a hash of an old block. Only the exact line
 * `POSTMARK_SENDER_EMAIL = var.sender_email` is put back; the address of today is not read or judged here.
 */
export const withoutNh403Sender = (text: string): string =>
  text.replace(/^([ \t]*POSTMARK_SENDER_EMAIL\s*=\s*)var\.sender_email[ \t]*$/gm, (_all, head: string) => `${head}"ignecious@obsydiantechnologies.com"`);
