import { expect, type Page } from '@playwright/test';
import { main, personHeader } from './record';

/** NH-500: on pepla-dev, under several workers, the read of a candidate (GET /v1/candidates/<id>) can answer 503 and the page shows
 *  "This candidate could not be loaded." with "Try again". The dev tests open a seeded candidate and wait for the person header, so one
 *  503 failed them (nightlies 24-31 Dec). This opens the address, and while the page shows that failure line instead of the header it
 *  presses "Try again", at most three times. The words are the page's own; nothing else is relaxed: the header must still be drawn. */
export async function openSeededCandidate(page: Page, address: string): Promise<void> {
  await page.goto(address);
  const failed = main(page).getByText('This candidate could not be loaded.', { exact: true });
  for (let attempt = 0; attempt < 3; attempt++) {
    await expect(personHeader(page).or(failed).first()).toBeVisible({ timeout: 20_000 });
    if (await personHeader(page).count()) return;
    await main(page).getByRole('button', { name: 'Try again', exact: true }).click();
  }
}
