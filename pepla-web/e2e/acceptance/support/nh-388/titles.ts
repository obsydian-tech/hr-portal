/**
 * NH-388 (MT-02) step A: on a signed-in page the tab says "{page} · {company}" once the company's name is read, and "{page}" alone
 * until then or when the read fails (D-388.5). Older tests that pinned "{page} · Naleko People" use these (child locks of nh-388):
 * the page part stays exact; the product name never comes back.
 */
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** "{page}" alone or "{page} · {a company name}", never "{page} · Naleko People". */
export const signedInTitle = (page: string): RegExp => new RegExp(`^${esc(page)}(?: · (?!Naleko People$)[^·]+)?$`);
export const isSignedInTitle = (title: string, page: string): boolean => signedInTitle(page).test(title);
/** W-388.2: the connection words on signed-in pages (the shared sign-in, forgot-password and set-password pages keep theirs). */
export const OFFLINE_SIGNED_IN = "We can't connect right now. Check your connection and try again.";
/** What the shared test setup (support/fixtures.ts) answers GET /v1/company with when a test does not answer it itself. */
export const DEFAULT_COMPANY = 'Sunbird Bakery';

/**
 * Answers GET /v1/company on the fake API hosts (*.invalid) with DEFAULT_COMPANY, as the
 * no-backend fixture does for every test page. Reference pictures taken in their own browser
 * context call this so they show the same frame as the journey (NH-388 moves).
 */
export async function answerDefaultCompany(context: import('@playwright/test').BrowserContext): Promise<void> {
  await context.route((url) => /\/v1\/company\/?$/.test(url.pathname) && url.hostname.endsWith('.invalid'), (route) => route.request().method() === 'OPTIONS'
    ? route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, OPTIONS' } })
    : route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify({ name: DEFAULT_COMPANY, paused: false }) }));
}
