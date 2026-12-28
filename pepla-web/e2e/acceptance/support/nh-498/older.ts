import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Child locks of NH-498 (cards/nh-498.md): what the older locks may let through, and nothing more.
 *
 * onb-10 AC-9 (onb-10.6) and onb-20 AC-8 (onb-20.4) hold a hash of lambda/generateDocumentUploadUrl/index.mjs. withoutNh498 takes NH-498's four
 * edits out, only when all four are there, each exactly once, as edits.json has them (made from the practice build). Anything else is returned as
 * it is, so those hashes still fail on any other change.
 */
const FILE = 'lambda/generateDocumentUploadUrl/index.mjs';
const EDITS = JSON.parse(readFileSync(join(__dirname, 'edits.json'), 'utf8')) as [string, string][];

export function withoutNh498(file: string, src: string): string {
  if (file.replace(/^\.?\//, '') !== FILE) return src;
  if (!EDITS.every(([mine]) => src.split(mine).length === 2)) return src;
  return EDITS.reduce((s, [mine, was]) => s.replace(mine, () => was), src);
}
