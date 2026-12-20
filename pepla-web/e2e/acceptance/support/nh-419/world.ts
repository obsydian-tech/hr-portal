import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { avatarButton } from '../fixtures';

/**
 * NH-419 (MT-09 sign-out leftover), lock nh-419: the two button presses the locked NH-412 and NH-416 worlds do not give. Nothing
 * here calls AWS, Bedrock or any paid AI, and nothing here changes a locked stand-in.
 *
 *  - startSignOut() presses Sign out in the account menu and does NOT wait for the sign-in page (signOutHere() in
 *    support/nh-412/world.ts waits for it, which cannot be done while the sign-out's own renewal is held).
 *  - pressExport() presses Export on the People page (HR). That button runs `doExport()` -> `PeopleService.export()` ->
 *    `AuthService.idToken()`, a plain click handler with no guard, so it reads the saved sign-in while the page is still on screen.
 *  - onPeoplePage() waits until the People page has its list.
 */

/** Presses Sign out in the account menu. Returns at once: the sign-in page is not awaited. */
export async function startSignOut(page: Page): Promise<void> {
  await avatarButton(page).click();
  await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
}

/** Presses Export on the People page. Playwright's own click checks the button can be hit (nothing over it). */
export async function pressExport(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Export', exact: true }).click();
}

/** The People page is up loaded (the Export button, and the list answered). */
export async function onPeoplePage(page: Page): Promise<void> {
  await expect(page, 'the People page').toHaveURL(/\/hr\/people(\?.*)?$/, { timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Export', exact: true }), 'the Export button').toBeVisible({ timeout: 15_000 });
  // The People list stand-in starts empty: the page is loaded when it says so (no list, no skeleton).
  await expect(page.getByText('No one yet', { exact: true }), 'the list has loaded (empty)').toBeVisible({ timeout: 15_000 });
}
