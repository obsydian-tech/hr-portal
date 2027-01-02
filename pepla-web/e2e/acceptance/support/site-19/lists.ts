/** Made-up pull requests for site-19.spec.ts, from the kit of NH-597's spec (compare-rules.mjs). Paths from pepla-web/. */
const A = 'e2e/acceptance/', S = 'src/app/ds/site/', Y = 'src/styles/design-system/';
const specs = (...names: string[]): string[] => names.map((n) => `${A}${n}.spec.ts`);
const card = (n: number, ...more: string[]): string[] => [`${A}site-${n}.spec.ts`, `${A}cards/site-${n}.md`, `${A}support/site-${n}/page.ts`, ...more];
const product = (n: number, folder: string, old: string, ...more: string[]): string[] =>
  card(n, `${S}learn/${folder}/page.ts`, `${S}learn/content/${folder}.ts`, ...specs(old, 'nh-396-page'), `${A}support/site-16/map.ts`, ...more);

/** Every change the calm site cards plan to make. All thirteen older file checks let each of them through. */
export const PLANNED: Record<string, string[]> = {
  'SITE-19 itself': [
    ...specs('site-19', 'site-03', 'site-04', 'site-05', 'site-07', 'site-08', 'site-09', 'site-10', 'site-11', 'site-12', 'site-13', 'site-14', 'site-15', 'site-16'),
    `${A}cards/site-19.md`, `${A}support/site-19/file-rules.ts`, `${A}support/site-19/lists.ts`,
  ],
  'the design system sync with a changed site.css': [`${Y}sync.json`, `${Y}site.css`, `${Y}components.css`, ...specs('nh-359', 'nh-387'), `${A}support/rec-ui/kit.ts`],
  'SITE-21 step B': card(21, `${S}calm/record.ts`, 'src/app/app.routes.ts'),
  'SITE-22 step A': card(22, `${S}sections/landing.ts`, `${S}site-header.ts`, 'public/site/today.jpg', `${A}support/site-16/map.ts`, `${A}support/nh-501/look.ts`,
    ...specs('site-01', 'site-04', 'site-05', 'site-07', 'site-16', 'nh-359', 'nh-396-page', 'nh-485', 'nh-501', 'nh-502')),
  'SITE-22 step B': card(22, `${S}calm/record.ts`),
  'SITE-23': product(23, 'onboarding', 'site-10', 'public/site/document.jpg'),
  'SITE-24': product(24, 'recruitment', 'site-09', ...specs('nh-402')),
  'SITE-25': product(25, 'compliance', 'site-11'),
  'SITE-26': product(26, 'leave', 'site-12'),
  'SITE-27': product(27, 'security', 'site-13'),
  'SITE-28': product(28, 'platform', 'site-14'),
  'SITE-29': card(29, `${S}forms/form.page.ts`, ...specs('site-15', 'nh-501')),
  "SITE-30's page change": card(30, `${S}sections/landing-old.ts`, 'src/app/app.routes.ts', `${A}support/site-08/learn-page.ts`, ...specs('site-02', 'site-16')),
};
