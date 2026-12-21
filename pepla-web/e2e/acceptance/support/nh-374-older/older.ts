import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Child lock of NH-374 step A (cards/nh-374.md) for older locks that pin lambda/reviewDocumentVerification/index.mjs byte for byte (onb-09
 * AC-10 reads it as a hash, onb-10 AC-9, onb-20 AC-8, onb-22 AC-10): NH-374 adds one `hash:` line group to that file (edits.json, made from
 * the practice build's diff; the builder copies it exactly). withoutNh374 turns NH-374's version back into develop's only when the edit is
 * there exactly once; anything else comes back unchanged, so the older pin still fails on any other change.
 */
const EDITS = JSON.parse(readFileSync(join(__dirname, 'edits.json'), 'utf8')) as Record<string, [string, string][]>;
export function withoutNh374(file: string, src: string): string {
  const edits = EDITS[file.replace(/^\.?\//, '')];
  if (!edits) return src;
  if (!edits.every(([mine]) => src.split(mine).length === 2)) return src;
  return edits.reduce((s, [mine, was]) => s.replace(mine, () => was), src);
}
