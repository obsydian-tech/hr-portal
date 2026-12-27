import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';

/** NH-344 AC-12 (and rec-ui-05 AC-6, child lock rec-ui-05.7): which files of the app hold code that sends a reminder draft. */
const SRC = join(__dirname, '..', '..', '..', '..', 'src');
/** The "Waiting for you" page, from pepla-web/src. */
export const WAITING_PAGE = 'app/features/recruitment/waiting.page.ts';
const files = (d: string): string[] => readdirSync(d).flatMap((n) => { const f = join(d, n); return statSync(f).isDirectory() ? files(f) : [f]; });
/** Every .ts and .html file (the generated API types left out) that names a drafts path and holds a send path, from pepla-web/src. */
export function draftSendFiles(): string[] {
  return files(SRC)
    .filter((f) => /\.(ts|html)$/.test(f) && !f.endsWith('openapi.d.ts'))
    .filter((f) => { const s = readFileSync(f, 'utf8'); return /\/drafts\b/.test(s) && /\/send\b|['"`]send['"`]/.test(s); })
    .map((f) => f.slice(SRC.length + 1).split(sep).join('/'))
    .sort();
}
