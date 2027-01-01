import { expect, type Page } from '@playwright/test';
import { main, personHeader } from './record';

/** NH-500: on pepla-dev, under several workers, the first read of a candidate (GET /v1/candidates/<id>) can answer 503 and the page shows
 *  its failure line. Press "Try again" once, and only after a 503 (the same rule as int-ui-02 AC-11 and int-ui-05 AC-10); any other answer
 *  is left to fail the test. The person header must still be drawn. */
export async function openSeededCandidate(page: Page, address: string): Promise<void> {
  const id = new URL(address, 'http://x').pathname.split('/').pop()!;
  const first = page.waitForResponse((r) => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith(`/v1/candidates/${id}`), { timeout: 20_000 });
  await page.goto(address);
  if ((await first).status() === 503) await main(page).getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(personHeader(page)).toBeVisible({ timeout: 20_000 });
}
