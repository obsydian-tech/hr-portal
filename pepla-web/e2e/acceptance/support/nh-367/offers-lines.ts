import { createHash } from 'node:crypto';

/**
 * NH-367: the exact text this card adds to lambda/shared/recruitment-actions/offers.mjs, and the one line it changes (D-367.10, T-367.1 in
 * cards/nh-367.md). The older locks that pin offers.mjs by hash (rec-16 AC-6 (c) by child lock rec-16.11, rec-05.5 AC-9 (a) by child lock
 * rec-05.5.2) read the file through offersWithoutNh367 first, so they accept the file as it is, or the file plus exactly these lines and
 * nothing else. No word list and no rule: each line is matched as the whole line (leading and trailing spaces aside, runs of spaces as one),
 * once. A second copy of a line, a line with anything more on it, or any other change stays in the text and breaks the older hash.
 */
export const NH367_ADDED = [
  "import { handOverItems } from '../people-hand-over.mjs'; // NH-367",
  'const people = handOverItems({ tenantId: ctx.tenantId, employee, offer: row, claims, at, table: process.env.CORE_PEOPLE_TABLE }); // NH-367',
  '...people, // NH-367',
] as const;
/** [the line as NH-367 leaves it, the line as develop has it]. */
export const NH367_CHANGED: readonly (readonly [string, string])[] = [
  [
    "if (Array.isArray(reasons) && reasons.length === 9 && reasons[4]?.Code === 'ConditionalCheckFailed') return conflict('EMAIL_IS_EMPLOYEE');",
    "if (Array.isArray(reasons) && reasons.length === 5 && reasons[4]?.Code === 'ConditionalCheckFailed') return conflict('EMAIL_IS_EMPLOYEE');",
  ],
];

const norm = (l: string) => l.trim().replace(/[ \t]+/g, ' ');

/** offers.mjs with NH-367's added lines taken out (each once) and its changed line read back as develop's (once). */
export function offersWithoutNh367(text: string): string {
  const added = new Set<string>(NH367_ADDED);
  const changed = new Map<string, string>(NH367_CHANGED.map(([now, was]) => [now, was]));
  const out: string[] = [];
  for (const line of text.split(/(?<=\n)/)) {
    const n = norm(line);
    if (added.has(n)) { added.delete(n); continue; }
    const was = changed.get(n);
    if (was !== undefined) { changed.delete(n); out.push(line.replace(line.trim(), was)); continue; }
    out.push(line);
  }
  return out.join('');
}

/** The text of T-367.1 as the card gives it: the added lines, then each changed pair as "- old" / "+ new", one per line. */
export const nh367Text = () => [...NH367_ADDED, ...NH367_CHANGED.flatMap(([now, was]) => [`- ${was}`, `+ ${now}`])].map(norm).join('\n');
/** SHA-256 of nh367Text(). Pinned here and in cards/nh-367.md (T-367.1). */
export const NH367_TEXT_SHA = 'ed0cbd9e7a44a1414d3157c2834a38e90091dab6ced7e7d3a22bc560ae0561cf';
export const shaOf = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
