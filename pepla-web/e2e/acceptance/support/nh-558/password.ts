import { expect, type Locator, type Page } from '@playwright/test';

/**
 * NH-558: the password box that opens on "Send to HR" of a bank change and on "Approve" of a bank request. Words: specs/NH-558.md section 3.
 * Older tests that send or approve a bank change take this one step (`typePassword`).
 */
export const ASK = {
  employee: { heading: 'Your password', line: 'We ask again before your bank account changes.', action: 'Send to HR' },
  hr: { heading: 'Approve new account?', line: (name: string, last4: string) => `${name}'s pay will go to •••• ${last4}.`, action: 'Approve' },
  box: 'Your password',
  cancel: 'Cancel',
  wrong: 'Password is incorrect.',
  empty: 'Enter your password.',
  tooMany: 'Too many attempts. Try again in a few minutes.',
  offline: "We can't connect right now. Check your connection and try again.", // NH-388: no product name after sign-in
};
/** An invented password: the browser run's stand-in for the sign-in service takes any, unless a test tells it to check. */
export const PASSWORD = 'winter-protea-2026';

export const askDialog = (page: Page, who: 'employee' | 'hr'): Locator => page.getByRole('dialog', { name: ASK[who].heading, exact: true });
export const passwordBox = (dialog: Locator): Locator => dialog.locator('input').and(dialog.getByLabel(ASK.box, { exact: true }));
export const askButton = (dialog: Locator, name: string): Locator => dialog.getByRole('button', { name, exact: true });

/** The box is open: type the password and press the dialog's own button. */
export async function typePassword(page: Page, who: 'employee' | 'hr', password = PASSWORD): Promise<void> {
  const d = askDialog(page, who);
  await expect(d, 'the password is asked first (NH-558)').toBeVisible();
  await passwordBox(d).fill(password);
  await askButton(d, ASK[who].action).click();
}
