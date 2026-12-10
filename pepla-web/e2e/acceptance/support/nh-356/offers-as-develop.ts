import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * NH-356 (child locks rec-05.5.1 and rec-16.10): offers.mjs read back as on develop d7ce49d apart from createOffer.
 *
 * NH-356 changes createOffer (D-356.2): a plain NOT_HIRED_PENDING check, a third transaction item and item-aware cancel answers. The two
 * older hash pins of offers.mjs (rec-05.5 AC-9 (a), rec-16 AC-6 (c)) read the file with this one region put back to its develop text: from
 * the line that starts `export async function createOffer(` up to (not including) the line that starts `/** People of this company holding
 * the approver tick`. A helper NH-356 needs goes inside that region (after createOffer, before that comment); every other line of the
 * file stays byte for byte as the older pins judge it, so a change to any other function still moves the pins. The develop text of the
 * region is ./create-offer-d7ce49d.txt (offers.mjs at d7ce49d, lines 268 to 337). If either line is missing or appears twice, the file
 * is returned unchanged, so the pin fails.
 */
export const START = 'export async function createOffer(';
export const END = '/** People of this company holding the approver tick';
const DEVELOP = readFileSync(join(__dirname, 'create-offer-d7ce49d.txt'), 'utf8');

export function offersAsDevelop(text: string): string {
  const lines = text.split(/(?<=\n)/);
  const starts = lines.flatMap((l, i) => (l.startsWith(START) ? [i] : []));
  const ends = lines.flatMap((l, i) => (l.startsWith(END) ? [i] : []));
  if (starts.length !== 1 || ends.length !== 1 || ends[0]! < starts[0]!) return text;
  return [...lines.slice(0, starts[0]), DEVELOP, ...lines.slice(ends[0])].join('');
}

/** The createOffer region of offers.mjs as it is now ('' when the two lines are not found once each, in order). */
export function createOfferRegion(text: string): string {
  const lines = text.split(/(?<=\n)/);
  const s = lines.findIndex((l) => l.startsWith(START));
  const e = lines.findIndex((l) => l.startsWith(END));
  if (s < 0 || e < s || lines.filter((l) => l.startsWith(START)).length !== 1 || lines.filter((l) => l.startsWith(END)).length !== 1) return '';
  return lines.slice(s, e).join('');
}
