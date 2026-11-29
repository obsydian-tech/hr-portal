import { HELP_GUEST_LINK } from '../fixtures/help-company';
import { expect, test } from '../support/help';

/**
 * INT-UI-04.3 · Help pictures: the guest page before the interview (Jira NH-319).
 * Spec: onboarding-cards/specs/INT-UI-04.3.md
 *
 * A panel guest at the fake company Sunbird Bakery opens their feedback link before the interview
 * starts. The page shows who and when, the day the link expires, and the message that feedback opens
 * when the interview starts. There is no form.
 *
 * Normal run: checks the journey. Help mode (HELP_SHOTS=1): one picture per width in
 * help/media/<desktop|phone>/guest-before-interview/01-before-the-interview.png, no video.
 * Pictures arrive only through the help retake pull request.
 *
 * No backend: the browser answers the one link read with HELP_GUEST_LINK from
 * e2e/fixtures/help-company.ts. Any other request outside the app and the Google Fonts files
 * fails the journey. Nothing here calls an AI service.
 */

// Font files are the one outside host the app needs: the Google Fonts stylesheet and its files.
const FONT_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);

test('A guest opens the link before the interview', async ({ page, context, help, baseURL }) => {
  help.noVideo();
  const { token, answer } = HELP_GUEST_LINK;

  // Everything that is not the app, the one link read or the font files is refused and counted.
  const appHost = new URL(baseURL!).host;
  const refused: string[] = [];
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.host === appHost || FONT_HOSTS.has(url.host)) return route.fallback();
    refused.push(url.href);
    return route.abort('blockedbyclient');
  });

  // Installed after the catch-all, so it answers the one link read first (and its preflight, if the browser sends one).
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, OPTIONS' };
  await context.route(
    (url) => url.host !== appHost && url.pathname === `/v1/scoring-links/${token}`,
    (route) => {
      const method = route.request().method();
      if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      if (method !== 'GET') return route.fulfill({ status: 405, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ message: 'Method not allowed' }) });
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(answer) });
    },
  );

  await page.goto(`/score#token=${token}`);
  await expect(page.getByRole('heading', { level: 1, name: `Interview feedback for ${answer.candidate_first} ${answer.candidate_last}`, exact: true })).toBeVisible();
  await expect(page.locator('pp-section-message')).toBeVisible();

  // Before the interview there is nothing to fill in.
  await expect(page.locator('form, input, textarea, [role=slider], [role=radio]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Submit feedback' })).toHaveCount(0);

  await help.shot('guest-before-interview/01-before-the-interview');

  expect(refused, 'the page asked a host other than the app, the one link read or the font files').toEqual([]);
});
