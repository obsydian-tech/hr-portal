import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * REC-UI-06 step B (NH-232): the real Lambda files the Flags tests read, run in a separate Node process (they are ES modules).
 *   - engineRows(rules): what the engine runs, `withAddedRules(rules)` (lambda/shared/standard-rules.mjs), kept to the ids that have a
 *     kit title (FLAG_TITLES, lambda/shared/flag-titles.mjs): the rows the page must list (spec rule 8, flags map rule 1). Used only on
 *     pepla-dev (B-7), where the stored rules are not known in advance; the no-backend tests write their expected rows out in full.
 *   - validates(data): the real save check `validate('INTELLIGENCE_RULES', data)` (lambda/shared/recruitment-settings.mjs), so a save
 *     the page sends is one the real Lambda would take (flags map check round 2: a 9-rule company's save is not refused).
 *   - addedRules(): ADDED_RULES, the built-in copies of the two gone-quiet rules.
 * Nothing here calls AWS or any AI.
 */

const SHARED = join(__dirname, '..', '..', '..', '..', '..', 'lambda', 'shared');
const url = (f: string) => JSON.stringify(pathToFileURL(join(SHARED, f)).href);

function run<T>(code: string, input: unknown): T {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', input: JSON.stringify(input ?? null) });
  if (r.status !== 0) throw new Error(`the Lambda files could not be read: ${r.stderr}`);
  return JSON.parse(r.stdout) as T;
}
const READ_STDIN = `let s = ''; for await (const c of process.stdin) s += c; const input = JSON.parse(s);`;

export type Row = { id: string; title: string; enabled: boolean };

/** The rows the page lists for these stored rules: the engine's rules with a kit title, in the engine's order. */
export function engineRows(rules: unknown[]): Row[] {
  return run<Row[]>(`${READ_STDIN}
    const { withAddedRules } = await import(${url('standard-rules.mjs')});
    const { FLAG_TITLES } = await import(${url('flag-titles.mjs')});
    process.stdout.write(JSON.stringify(withAddedRules(input).filter((r) => FLAG_TITLES[r.id]).map((r) => ({ id: r.id, title: FLAG_TITLES[r.id], enabled: r.enabled === true }))));`, rules);
}

/** True when the real Lambda's save check takes this INTELLIGENCE_RULES data. */
export function validates(data: unknown): boolean {
  return run<boolean>(`${READ_STDIN}
    const { validate } = await import(${url('recruitment-settings.mjs')});
    process.stdout.write(JSON.stringify(validate('INTELLIGENCE_RULES', input) === true));`, data);
}

let added: any[] | undefined;
/** The built-in copies of RULE-QUIET-001 and RULE-QUIETSTRONG-001, in ADDED_RULES order. */
export function addedRules(): any[] {
  added ??= run<any[]>(`const { ADDED_RULES } = await import(${url('standard-rules.mjs')}); process.stdout.write(JSON.stringify(ADDED_RULES));`, null);
  return structuredClone(added);
}

/** The kit titles of the flags, by rule id (FLAG_TITLES). */
export function flagTitles(): Record<string, string> {
  return run<Record<string, string>>(`const { FLAG_TITLES } = await import(${url('flag-titles.mjs')}); process.stdout.write(JSON.stringify(FLAG_TITLES));`, null);
}
