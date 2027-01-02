/**
 * SITE-19 (NH-597): which pull requests the older site cards still judge. Pure functions on a list of changed files (paths from pepla-web/),
 * so site-19.spec.ts can try them on made-up lists. The older specs call them with the real list; how that list is read stays in each spec.
 * SITE-30 takes old site cards away: keep this folder, site-03, site-04 and site-05 need it.
 */

const ACC = 'e2e/acceptance/';

/** A finished card (site-07 to site-16) judges only a change that holds its own notes file. Nothing else wakes it, not even its own page, test or support files. */
export const carriesNotes = (card: string, changed: readonly string[]): boolean => changed.includes(`${ACC}cards/${card}.md`);

export type Guard = 'site-03' | 'site-04' | 'site-05';
export type Verdict = {
  /** False: this pull request changes no site file, so there is nothing to judge. */
  judged: boolean;
  /** Changed files outside the site. */
  refused: string[];
  /** Those of them that are signed-in code, or the generated list ds/all.ts. */
  signedIn: string[];
};

/** What wakes all three guards. */
const isSiteFile = (f: string): boolean =>
  /^src\/app\/ds\/site\//.test(f) || /^src\/app\/features\/public\//.test(f) ||
  /^e2e\/acceptance\/(site-\d{2}\.spec\.ts|support\/site-\d{2}\/|cards\/site-\d{2}\.md)/.test(f);
/** What wakes site-03 as well. app.routes.ts is in no trigger: other cards add routes there too. */
const wakesSite03Too = (f: string): boolean => /^src\/app\/(site\.routes|app\.routes\.server)\.ts$/.test(f) || /^e2e\/parity\//.test(f);

/** Left out of a woken change before it is judged: the lock check guards the acceptance tests, and public/site/ holds only the site's own pictures. */
const leftOut = (f: string): boolean => f.startsWith(ACC) || f.startsWith('public/site/');

const allowed = (f: string): boolean =>
  /^src\/app\/ds\/site\//.test(f) || /^src\/app\/features\/public\//.test(f) || /^src\/app\/(app\.routes|app\.routes\.server|site\.routes)\.ts$/.test(f) ||
  /^e2e\/parity\//.test(f) || f === 'angular.json' || f === 'src/styles.css' || f === 'README.md' || /^src\/styles\/design-system\//.test(f) ||
  f === 'src/app/ds/core/icon.registry.ts' || /^scripts\/(design-system-sync\.mjs|verify-design\.mjs|verify-design\.test\.mjs)$/.test(f);

const isSignedIn = (f: string): boolean => f === 'src/app/ds/all.ts' || (f.startsWith('src/app/features/') && !f.startsWith('src/app/features/public/'));

/** The exceptions of earlier cards, made for their own pull requests (child locks site-03.7 to 03.9, 04.10 to 04.12, 05.4 to 05.6). */
function withoutExceptions(changed: readonly string[]): string[] {
  let files = [...changed];
  // NH-388: its moves of site-01 (home link names the company) and of the site-03/04/05 file rules are not a site change.
  if (files.includes(`${ACC}cards/nh-388.md`)) files = files.filter((f) => !/^e2e\/acceptance\/site-0[1345]\.spec\.ts$/.test(f));
  // NH-501: its tests beside a change to the site are not a site change.
  files = files.filter((f) => !/^e2e\/acceptance\/(nh-501\.spec\.ts|cards\/nh-501\.md|support\/nh-501\/[\w-]+\.ts)$/.test(f));
  // NH-502: it moves the light mark out of the site's folder and puts the Light or Dark choice in the app. Exactly its own app files and tests are left out.
  if (files.includes(`${ACC}cards/nh-502.md`)) files = files.filter((f) => !/^(e2e\/acceptance\/(nh-502\.spec\.ts|nh-485\.spec\.ts|cards\/nh-502\.md|support\/nh-502\/[\w-]+\.ts)|src\/index\.html|src\/app\/(app|core\/theme(\.spec)?|features\/(hr\/hr|admin\/admin|recruitment\/manager|start\/employee)-shell)\.ts)$/.test(f));
  return files;
}

/** The standing guards, site-03 AC-12, site-04 AC-12 and site-05 AC-9: a change to the site changes nothing outside it. */
export function siteGuard(card: Guard, changed: readonly string[]): Verdict {
  const files = withoutExceptions(changed);
  if (!files.some((f) => isSiteFile(f) || (card === 'site-03' && wakesSite03Too(f)))) return { judged: false, refused: [], signedIn: [] };
  const refused = files.filter((f) => !leftOut(f) && (!allowed(f) || (card === 'site-05' && /\.\./.test(f))));
  return { judged: true, refused, signedIn: refused.filter(isSignedIn) };
}
