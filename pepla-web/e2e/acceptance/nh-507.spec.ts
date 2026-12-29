import { mergeTests, type Page } from '@playwright/test';
import { ON_DEV, expect } from './support/fixtures';
import { InviteFake, newToken } from './support/onb-17/invite-fake';
import { GuestFake } from './support/rec-ui-03/guest-fake';
import { iso, signInAs } from './support/rec-ui/harness';
import { P, test as ownTest } from './support/rec-ui-03/own';

/**
 * NH-507 · The sign-in box is cut off on small phones (green, small). Lock acceptance-lock/nh-507.
 * Spec: onboarding-cards/specs/NH-507.md. Notes for the builder: cards/nh-507.md.
 *
 * The frame (`pp-sign-in-page`) holds every screen below. On a screen with a password box the white box could not go under 370 wide.
 * Every test sets its own widths, because the phone project is 390 wide, where the box is on screen and only off centre.
 * AC-5 (the app is synced to design system PR 85) is the version checks this lock moves in 18 older files.
 * No test on pepla-dev: nothing changes on the server. Nothing here calls Bedrock or any paid AI.
 */

const test = mergeTests(ownTest).extend<{ invite: InviteFake; guest: GuestFake }>({
  invite: async ({ context, cognito, baseURL }, use) => {
    const fake = new InviteFake(new URL(baseURL!).origin, cognito);
    await fake.install(context);
    await use(fake);
  },
  guest: async ({ context, baseURL }, use) => {
    const fake = new GuestFake(new URL(baseURL!).origin);
    await fake.install(context);
    await use(fake);
  },
});

const PHONE_WIDTHS = [320, 360, 390];
const COMPUTER_WIDTHS = [768, 1280];

type Fx = Parameters<Parameters<typeof test>[2]>[0];
type Screen = { name: string; passwords: boolean; noButton?: boolean; open: (fx: Fx) => Promise<void> };

const heading = (page: Page) => page.getByRole('heading', { level: 1 });

const SCREENS: Screen[] = [
  {
    name: 'Sign in',
    passwords: true,
    open: async ({ page }) => {
      await page.goto('/sign-in');
      await expect(page.getByLabel('Email')).toBeVisible();
    },
  },
  {
    name: 'Sign in with its field errors',
    passwords: true,
    open: async ({ page }) => {
      await page.goto('/sign-in');
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(page.locator('[aria-invalid=true]').first()).toBeVisible();
    },
  },
  {
    name: 'Forgot password, first screen',
    passwords: false,
    open: async ({ page }) => {
      await page.goto('/forgot-password');
      await expect(page.locator('input[type=email]')).toBeVisible();
    },
  },
  {
    name: 'Forgot password, Enter the code',
    passwords: true,
    open: async ({ page }) => {
      await page.goto('/forgot-password');
      await page.locator('input[type=email]').fill('naledi@sunbird-bakery.co.za');
      await page.locator('pp-sign-in-actions button').first().click();
      await expect(heading(page)).toHaveText('Enter the code');
    },
  },
  {
    name: 'Set your password',
    passwords: true,
    open: async ({ page, invite }) => {
      const token = newToken();
      invite.add(
        {
          company: 'Mokoena Logistics',
          hrPartnerName: 'Thandeka Dlamini',
          person: { email: 'lerato.molefe@gmail.com', givenName: 'Lerato', familyName: 'Molefe', groups: ['employee'] },
          startDate: '2026-12-01',
          state: 'ok',
        },
        token,
      );
      await page.goto(`/set-password#token=${token}`);
      await expect(page.getByLabel('New password', { exact: true })).toBeVisible();
    },
  },
  {
    name: 'Link expired',
    passwords: false,
    noButton: true,
    open: async ({ page }) => {
      await page.goto('/set-password');
      await expect(heading(page)).toHaveText(/expired/);
    },
  },
  {
    name: 'Guest interview feedback',
    passwords: false,
    open: async ({ page, guest }) => {
      const token = 'nh507' + 'x'.repeat(30);
      guest.add(token, {
        candidate_first: 'Bongani',
        candidate_last: 'Mthembu',
        role_title: 'Fleet controller',
        interview_type: 'TECHNICAL',
        interview_at: '2026-11-03T08:00:00.000Z',
        criteria: [{ key: 'forklift_safety', label: 'Forklift safety' }, { key: 'route_planning', label: 'Route planning' }],
        expires_at: '2026-11-10T08:00:00.000Z',
      });
      await page.goto(`/score#token=${token}`);
      await expect(page.getByRole('slider')).toHaveCount(2);
    },
  },
  {
    name: "Panel member's own feedback",
    passwords: false,
    open: async ({ page, signIn, cognito, modules, hire, own }) => {
      own!.put({
        id: 'iv-nh-507',
        company: 'A',
        first: 'Bongani',
        last: 'Mthembu',
        role: 'Fleet controller',
        type: 'TECHNICAL',
        at: iso(Date.UTC(2026, 10, 18, 7)),
        status: 'SCHEDULED',
        snapshot: [{ key: 'forklift_safety', label: 'Forklift safety' }, { key: 'route_planning', label: 'Route planning' }],
        panel: [P.employee.email],
      });
      await signInAs(signIn, cognito, modules, hire, P.employee);
      await expect(page).toHaveURL(P.employee.lands!);
      await page.goto('/hire/feedback/iv-nh-507');
      await expect(page.getByRole('slider')).toHaveCount(2);
    },
  },
];

/** Where the box, the frame and everything in the box sit, at the window's present width. */
async function measure(page: Page) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return page.evaluate(() => {
    const frame = document.querySelector('pp-sign-in-page')!;
    const box = document.querySelector('.pp-sign-in__card')!;
    const f = frame.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    const frameRight = f.left + frame.clientWidth;
    const shown = [...box.querySelectorAll('*')].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 1 && r.height > 1 && getComputedStyle(e).visibility !== 'hidden';
    });
    const name = (e: Element) => `${e.tagName.toLowerCase()} ${e.getAttribute('class') ?? ''} "${(e.textContent ?? '').trim().slice(0, 30)}"`;
    const outside = (left: number, right: number) =>
      shown.filter((e) => e.getBoundingClientRect().left < left - 0.5 || e.getBoundingClientRect().right > right + 0.5).map(name);
    const page = document.scrollingElement!;
    return {
      boxWidth: b.width,
      spaceLeft: b.left - f.left,
      spaceRight: frameRight - b.right,
      boxOffScreen: b.left < -0.5 || b.right > window.innerWidth + 0.5,
      controlsOffScreen: shown
        .filter((e) => e.matches('input, textarea, select, button, .pp-password'))
        .filter((e) => e.getBoundingClientRect().left < -0.5 || e.getBoundingClientRect().right > window.innerWidth + 0.5)
        .map(name),
      outOfBox: outside(b.left, b.right),
      buttons: shown.filter((e) => e.matches('button')).length,
      showPassword: shown.filter((e) => e.matches('.pp-password button')).length,
      pageSideways: page.scrollWidth - page.clientWidth,
      frameSideways: frame.scrollWidth - frame.clientWidth,
    };
  });
}

/** Opens the screen once, then measures it at each width. */
async function atWidths(fx: Fx, screen: Screen, widths: number[], check: (m: Awaited<ReturnType<typeof measure>>, at: string) => void): Promise<void> {
  await screen.open(fx);
  for (const width of widths) {
    await fx.page.setViewportSize({ width, height: 844 });
    check(await measure(fx.page), `at ${width} wide`);
  }
}

const noBackendOnly = () => test.skip(ON_DEV, 'Runs in the no-backend run only: it needs the stand-ins.');

for (const screen of SCREENS) {
  test.describe(screen.name, () => {
    test(`AC-1 fits from left to right: ${screen.name}`, async ({ page, signIn, cognito, modules, hire, own, invite, guest }) => {
      noBackendOnly();
      const fx = { page, signIn, cognito, modules, hire, own, invite, guest } as Fx;
      await atWidths(fx, screen, PHONE_WIDTHS, (m, at) => {
        if (!screen.noButton) expect(m.buttons, `there is a button to judge ${at}`).toBeGreaterThan(0);
        if (screen.passwords) expect(m.showPassword, `there is a Show password button to judge ${at}`).toBeGreaterThan(0);
        expect.soft(m.boxOffScreen, `the box is off the screen ${at}`).toBe(false);
        expect.soft(m.controlsOffScreen, `fields or buttons off the screen ${at}`).toEqual([]);
        expect.soft(m.outOfBox, `parts sticking out of the box ${at}`).toEqual([]);
      });
    });

    test(`AC-2 sits in the middle: ${screen.name}`, async ({ page, signIn, cognito, modules, hire, own, invite, guest }) => {
      noBackendOnly();
      const fx = { page, signIn, cognito, modules, hire, own, invite, guest } as Fx;
      await atWidths(fx, screen, PHONE_WIDTHS, (m, at) => {
        expect.soft(Math.abs(m.spaceLeft - m.spaceRight), `space left ${m.spaceLeft} and right ${m.spaceRight} ${at}`).toBeLessThanOrEqual(1);
      });
    });

    test(`AC-3 no sideways scroll: ${screen.name}`, async ({ page, signIn, cognito, modules, hire, own, invite, guest }) => {
      noBackendOnly();
      const fx = { page, signIn, cognito, modules, hire, own, invite, guest } as Fx;
      await atWidths(fx, screen, PHONE_WIDTHS, (m, at) => {
        expect.soft(m.pageSideways, `the page scrolls sideways ${at}`).toBeLessThanOrEqual(0);
        expect.soft(m.frameSideways, `the frame scrolls sideways ${at}`).toBeLessThanOrEqual(0);
      });
    });

    test(`AC-4 computer view is unchanged: ${screen.name}`, async ({ page, signIn, cognito, modules, hire, own, invite, guest }) => {
      noBackendOnly();
      const fx = { page, signIn, cognito, modules, hire, own, invite, guest } as Fx;
      await atWidths(fx, screen, COMPUTER_WIDTHS, (m, at) => {
        expect.soft(Math.abs(m.boxWidth - 400), `the box is ${m.boxWidth} wide ${at}`).toBeLessThanOrEqual(1);
        expect.soft(Math.abs(m.spaceLeft - m.spaceRight), `space left ${m.spaceLeft} and right ${m.spaceRight} ${at}`).toBeLessThanOrEqual(1);
      });
    });
  });
}
