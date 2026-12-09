import { HELP_GUEST_FEEDBACK } from '../fixtures/help-company';
import { expect, test } from '../support/help';

/**
 * NH-358 · Help pictures: a guest gives feedback (REC-UI-03 leftover, step B of the NH-302 spec).
 *
 * A panel guest at the fake company Sunbird Bakery opens their feedback link while the interview is on,
 * gives a score for each criterion, chooses a Decision, leaves Notes empty and submits.
 *
 * Normal run: checks the journey. Help mode (HELP_SHOTS=1): two pictures per width in
 * help/media/<desktop|phone>/guest-gives-feedback/ (01-the-form, 02-thank-you), no video.
 * Pictures arrive only through the help retake pull request.
 *
 * No backend: the browser answers the link read and the vote with HELP_GUEST_FEEDBACK from
 * e2e/fixtures/help-company.ts. Any other request outside the app and the Google Fonts files
 * fails the journey. Nothing here calls an AI service.
 */

const FONT_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);

test('A guest gives feedback', async ({ page, context, help, baseURL }, testInfo) => {
  help.noVideo();
  const { token, at, answer, form, body, saved } = HELP_GUEST_FEEDBACK;
  // The interview is on: the page clock is the time the guest's feedback was saved.
  await page.clock.setFixedTime(new Date(at));

  const appHost = new URL(baseURL!).host;
  const refused: string[] = [];
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.host === appHost || FONT_HOSTS.has(url.host)) return route.fallback();
    refused.push(url.href);
    return route.abort('blockedbyclient');
  });

  // Installed after the catch-all, so it answers the link read and the one vote first.
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
  const json = { ...cors, 'content-type': 'application/json' };
  const votes: unknown[] = [];
  await context.route(
    (url) => url.host !== appHost && url.pathname === `/v1/scoring-links/${token}`,
    (route) => {
      const req = route.request();
      const method = req.method();
      if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      if (method === 'GET') return route.fulfill({ status: 200, headers: json, body: JSON.stringify(answer) });
      if (method === 'POST') {
        votes.push(req.postDataJSON());
        return route.fulfill({ status: 200, headers: json, body: JSON.stringify(saved) });
      }
      refused.push(`${method} ${req.url()}`);
      return route.fulfill({ status: 405, headers: json, body: JSON.stringify({ message: 'Method not allowed' }) });
    },
  );

  await page.goto(`/score#token=${token}`);
  await expect(page.getByRole('heading', { level: 1, name: `Interview feedback for ${answer.candidate_first} ${answer.candidate_last}`, exact: true })).toBeVisible();
  await expect(page.getByRole('slider')).toHaveCount(answer.criteria.length);

  for (const s of form.scores) await page.getByRole('slider', { name: s.label, exact: true }).fill(String(s.value));
  await page.getByRole('radio', { name: new RegExp(`^${form.decision}\\b`) }).check({ force: true });
  const submit = page.getByRole('button', { name: 'Submit feedback' });
  await expect(submit).toBeEnabled();
  // The page scrolls inside its frame. Desktop: the top of the form (the scores and the Decision). Phone: the end of the form
  // (the Decision, the empty Notes and Submit feedback).
  const phone = testInfo.project.name === 'phone';
  await page.locator('pp-sign-in-page').evaluate((frame, end) => frame.scrollTo({ top: end ? frame.scrollHeight : 0, behavior: 'instant' }), phone);

  await help.shot('guest-gives-feedback/01-the-form');

  await submit.click();
  await expect(page.getByRole('slider')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: `Interview feedback for ${answer.candidate_first} ${answer.candidate_last}`, exact: true })).toBeVisible();

  await help.shot('guest-gives-feedback/02-thank-you');

  expect(votes, 'the page sends the one vote with the scores and the Decision chosen, and no notes').toEqual([body]);
  expect(refused, 'the page asked a host other than the app, the link or the font files').toEqual([]);
});
