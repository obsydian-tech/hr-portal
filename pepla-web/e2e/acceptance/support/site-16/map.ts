/**
 * SITE-16 (NH-221) the link map, copied from the spec's "Link map" (onboarding-cards/specs/NH-221.md, 7 Dec 2026). One row per entry: where it is (a region),
 * its words, and what it must be after the card: a page (`to`, an address the router opens), inactive (D-221.1: same element, no href, role="link",
 * aria-disabled="true", not in the Tab order, a click does nothing), or the same target as today (`same`). Words are matched with "Coming soon" taken out.
 */
export type Want = { to: string } | { off: true } | { same: string };
const P = (to: string): Want => ({ to });
const OFF: Want = { off: true };
const SAME = (href: string): Want => ({ same: href });

export const HOME = '/';
export const LEARN = ['/product/recruitment', '/product/onboarding', '/product/compliance', '/product/leave', '/trust', '/platform'] as const;
export const PAGES = [HOME, ...LEARN] as const;

/** A region: where its entries are and how an entry's words are read (`name`: a selector inside the entry, else its own text). */
export interface Region { key: string; scope: string; entry: string; name?: string; rows: Record<string, Want>; device?: 'desktop' | 'phone' }

const PRODUCT: Record<string, Want> = {
  'Employee Records': OFF,
  'Recruitment': P('/product/recruitment'),
  'Onboarding and Offboarding': P('/product/onboarding'),
  'Leave Management': P('/product/leave'),
  'Compliance Management': P('/product/compliance'),
  'HR Help Desk': OFF,
  'Performance Management': OFF,
  'Platform': P('/platform'),
};
/** Entries that keep their "Coming soon" pill (menu, sheet and footer). */
export const SOON = ['HR Help Desk', 'Performance Management', 'Payroll providers', 'Verification providers'];

/** The chrome: on every page. The menu is judged at 1280, the sheet at 390, the footer and header at both. */
export const CHROME: Region[] = [
  {
    key: 'menu', device: 'desktop', scope: 'nav.pp-site-menu', entry: 'a.pp-site-menu__link', name: '.pp-site-menu__name',
    rows: {
      ...PRODUCT,
      'API': OFF, 'MCP server': SAME('#mcp'), 'Events and webhooks': SAME('#events'), 'Payroll providers': OFF, 'Verification providers': OFF,
      'Help centre': OFF, 'Security and POPIA': P('/trust'), 'Developer documentation': OFF,
      'About Naleko Digital Solutions': OFF, 'Contact': OFF,
    },
  },
  { key: 'menu foot', device: 'desktop', scope: 'nav.pp-site-menu', entry: '.pp-site-menu__foot a', rows: { 'See it on a call': SAME('#demo') } },
  { key: 'menu Ask Batsi', device: 'desktop', scope: 'nav.pp-site-menu', entry: 'a.pp-site-menu__trigger', rows: { 'Ask Batsi': SAME('#batsi') } },
  {
    key: 'sheet', device: 'phone', scope: '.pp-site-sheet__panel', entry: 'a.pp-site-sheet__link',
    rows: { ...PRODUCT, 'Ask Batsi': OFF, 'Integrations': OFF, 'Resources': OFF, 'Company': OFF, 'Log in': SAME('/sign-in') },
  },
  { key: 'sheet buttons', device: 'phone', scope: '.pp-site-sheet__actions', entry: 'a', rows: { 'Book a demo': SAME('#demo'), 'Get started': SAME('#get-started') } },
  { key: 'header', scope: 'header.pp-site-header', entry: 'a.pp-site-header__primary, a.pp-site-header__secondary', rows: { 'Book a demo': SAME('#demo'), 'Get started': SAME('#get-started') } },
  ...([
    ['Product', PRODUCT],
    ['Ask Batsi', { 'What Batsi answers': OFF, 'Approvals and audit': OFF }],
    ['Integrations', { 'API': OFF, 'MCP server': OFF, 'Events and webhooks': OFF, 'Payroll providers': OFF, 'Verification providers': OFF }],
    ['Resources', { 'Help centre': OFF, 'Security and POPIA': P('/trust'), 'Developer documentation': OFF }],
    ['Company', { 'About Naleko Digital Solutions': OFF, 'Contact': OFF, 'Book a demo': SAME('#demo'), 'Get started': SAME('#get-started'), 'Log in': SAME('/sign-in') }],
  ] as [string, Record<string, Want>][]).map(([heading, rows]): Region => ({
    key: `footer ${heading}`, scope: `footer.pp-site-footer .pp-site-footer__col:has(> .pp-site-footer__heading:text-is("${heading}"))`, entry: 'a.pp-site-footer__link', rows,
  })),
  { key: 'footer legal', scope: 'footer.pp-site-footer .pp-site-footer__legal', entry: 'a.pp-site-footer__legal-link', rows: { 'Privacy notice': OFF, 'Terms of use': OFF, 'PAIA manual': OFF, 'Cookie notice': OFF } },
];

/** The home page's own links (the "Learn more" links, the module cards, the hero's Book a demo and the closing band: the spec's "home page and band Book a demo / Get started: same"). */
export const HOME_REGIONS: Region[] = [
  { key: 'home hero buttons', scope: 'main .pp-site-hero__actions', entry: 'a', rows: { 'Book a demo': SAME('#demo') } },
  { key: 'home closing band', scope: 'section#demo', entry: 'a', rows: { 'Book a demo': SAME('#demo'), 'Get started': SAME('#get-started') } },
  {
    key: 'home Learn more', scope: 'main', entry: 'a.pp-link',
    rows: {
      'Learn more about Recruitment': P('/product/recruitment'),
      'Learn more about Onboarding and Offboarding': P('/product/onboarding'),
      'Learn more about Leave Management': P('/product/leave'),
      'Learn more about Compliance Management': P('/product/compliance'),
      'Learn more about the platform': P('/platform'),
      'Learn more about security and POPIA': P('/trust'),
      'Learn more about Ask Batsi': OFF,
      'Read the developer documentation': OFF,
      'Contact the Naleko team': OFF,
    },
  },
  {
    key: 'home module cards', scope: '.pp-site-tiles', entry: 'a.pp-site-tile', name: '.pp-site-tile__title',
    rows: {
      'Employee Records': OFF, 'Recruitment': P('/product/recruitment'), 'Onboarding and Offboarding': P('/product/onboarding'), 'Leave Management': P('/product/leave'),
      'Compliance Management': P('/product/compliance'), 'HR Help Desk': OFF, 'Performance Management': OFF, 'Ask Batsi': SAME('#batsi'),
    },
  },
];

const RELATED: Record<(typeof LEARN)[number], Record<string, Want>> = {
  '/product/recruitment': { 'Onboarding and Offboarding': P('/product/onboarding'), 'Employee Records': OFF, 'API and MCP server': OFF },
  '/product/onboarding': { 'Recruitment': P('/product/recruitment'), 'Compliance Management': P('/product/compliance'), 'Employee Records': OFF },
  '/product/compliance': { 'Onboarding and Offboarding': P('/product/onboarding'), 'Employee Records': OFF, 'Events and webhooks': OFF },
  '/product/leave': { 'Employee Records': OFF, 'Onboarding and Offboarding': P('/product/onboarding'), 'Events and webhooks': OFF },
  '/trust': { 'Onboarding and Offboarding': P('/product/onboarding'), 'Employee Records': OFF, 'API, MCP and events': OFF },
  '/platform': { 'Onboarding and Offboarding': P('/product/onboarding'), 'Leave Management': P('/product/leave'), 'Security and POPIA': P('/trust') },
};

/** A Learn more page's own links: breadcrumb, page top buttons, trust strip, "Works together with", questions and the closing band. */
export function learnRegions(path: (typeof LEARN)[number]): Region[] {
  const trust = path === '/trust';
  return [
    { key: 'breadcrumb', scope: 'nav.pp-site-crumb', entry: 'a', rows: trust ? { 'Home': P('/'), 'Trust': OFF } : { 'Home': P('/'), 'Product': OFF } },
    { key: 'page top buttons', scope: '.pp-site-form-page--learn .pp-site-hero__actions', entry: 'a', rows: { 'Book a demo': SAME('#demo'), 'Get started': SAME('#get-started') } },
    { key: 'trust strip', scope: 'section.pp-site-strip', entry: 'a', rows: trust ? {} : { 'Security and POPIA': P('/trust') } },
    { key: 'Works together with', scope: 'section.pp-site-related', entry: 'a.pp-site-tile', name: '.pp-site-tile__title', rows: RELATED[path] },
    { key: 'questions', scope: 'section.pp-site-faq', entry: 'a.pp-link', rows: { 'Book a demo': SAME('#demo') } },
    { key: 'closing band', scope: 'section#demo', entry: 'a', rows: { 'Book a demo': SAME('#demo'), 'Get started': SAME('#get-started') } },
  ];
}

export const regionsOf = (path: string, device: 'desktop' | 'phone'): Region[] =>
  [...CHROME, ...(path === HOME ? HOME_REGIONS : learnRegions(path as (typeof LEARN)[number]))].filter((r) => !r.device || r.device === device);

/**
 * AC-6: anchors a page may keep although the page has no element with that id. Their targets belong to W-3 and SITE-06 (Book a demo, Get started), the
 * Ask Batsi band and the two integration tabs on the home page; on a Learn page each page's own click handler sends them on to the home page.
 */
export const ANCHORS_ALLOWED = ['#demo', '#get-started', '#batsi', '#mcp', '#events'];
