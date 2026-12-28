/**
 * Child lock nh-448.7 (28 Dec 2026, NH-490): nh-448 AC-11 asks that every line the permission check prints equals develop's. NH-490 saves
 * the employee row and the record in one transaction (D-490.1, no new permission), which the check now reads as an item list, so the one
 * "could not judge" line for createEmployee's TransactWriteItems changes its reason from "(input not readable)" to "(transaction items)".
 * The new line is the one allow/nh-490.json declares. On the pull request that brings it in (develop prints the old line, this tree the
 * new one), the lines may differ by exactly that swap: the old line gone once, the new line added once, nothing else, and the counts line
 * and the "## could not judge (n)" header unchanged (nh-448 AC-11 still compares the counts line). Once NH-490 is on develop the plain
 * equality applies again. No total, role or list is written here: only the difference counts.
 */
const squeeze = (l: string) => l.replace(/(\.m?[jt]s):\d+\)/g, '$1)').replace(/\s+/g, ' ').trim();
/** The line develop prints today, spaces squeezed to one and the line number left out. */
export const NH490_OLD_LINE = 'could not judge createEmployee dynamodb:TransactWriteItems - name not readable (input not readable) (lambda/createEmployee/index.mjs)';
/** The line NH-490 brings, the same way. */
export const NH490_NEW_LINE = 'could not judge createEmployee dynamodb:TransactWriteItems - name not readable (transaction items) (lambda/createEmployee/index.mjs)';
const has = (ls: string[], l: string) => ls.some((x) => squeeze(x) === l);

/** True on the pull request that brings NH-490's one transaction in: develop prints the old line and not the new, this tree the new and not the old. */
export function nh490Landing(was: string[], mine: string[]): boolean {
  return has(was, NH490_OLD_LINE) && !has(was, NH490_NEW_LINE) && has(mine, NH490_NEW_LINE) && !has(mine, NH490_OLD_LINE);
}

/** The reasons `mine` is not develop's `was` with only that one line swapped; empty when it is. Lines as nh-448 AC-11 strips them. */
export function nh490LineProblems(was: string[], mine: string[]): string[] {
  const added = mine.map(squeeze);
  const gone: string[] = [];
  for (const l of was.map(squeeze)) { const i = added.indexOf(l); if (i < 0) gone.push(l); else added.splice(i, 1); }
  return [
    ...(JSON.stringify(added) === JSON.stringify([NH490_NEW_LINE]) ? [] : [`the new lines are not exactly createEmployee's one swapped line: ${JSON.stringify(added)}`]),
    ...(JSON.stringify(gone) === JSON.stringify([NH490_OLD_LINE]) ? [] : [`the lines gone are not exactly createEmployee's old line: ${JSON.stringify(gone)}`]),
  ];
}
