import { ON_DEV, expect, test } from './support/fixtures';
import { DEV_ACCOUNT, maskedAt, runLoader, writtenAt, type LoaderRun } from './support/nh-447/run';

/**
 * NH-447 · Hide the dev test sign-in addresses in the public run logs (Jira NH-447, red, CI).
 * Spec: onboarding-cards/specs/NH-447.md (spec check round 2 PASS). Card notes: cards/nh-447.md. Lock acceptance-lock/nh-447.
 *
 * Every test runs the real scripts/ci/load-e2e-logins.py in a fresh python process against this card's own fake boto3
 * (support/nh-447/loader-run.py). The fake's addresses are made up, have capitals and a "+", and differ per role, so a mask of a
 * lower-cased or otherwise changed address does not match. The fake records, in order, every print and every write to
 * $GITHUB_ENV. No browser, no AWS, no AI. They run once, at 1280, before merge. There is no dev test (spec D-447.2): the
 * final check counts addresses in the merge run's job log.
 *
 * The logins are read from the env file the loader writes, never from a fixed list (standing line 14), so a later login is
 * covered too. No real sign-in address appears in this file.
 *
 * Expected on develop 24f8284 (before the build): AC-1 and AC-3 red (the address is never masked). AC-2 and AC-4 green: they
 * guard that the fix prints the address nowhere else and still prints nothing outside pepla-dev.
 */

const isPhone = (): boolean => test.info().project.name === 'phone-390';
const once = (): void => test.skip(ON_DEV || isPhone(), 'Runs once, at 1280, before merge: it runs the loader in a python process.');

let devRun: LoaderRun | null = null;
const dev = (): LoaderRun => (devRun ??= runLoader());
const MASK = '::add-mask::';

/** Every login the loader exported: its prefix (E2E_X), address and password. */
function logins(r: LoaderRun): { prefix: string; address: string; password: string }[] {
  return Object.keys(r.env)
    .filter((k) => /^E2E_[A-Z0-9_]+_EMAIL$/.test(k))
    .map((k) => {
      const prefix = k.slice(0, -'_EMAIL'.length);
      return { prefix, address: r.env[k]!, password: r.env[`${prefix}_PASSWORD`] ?? '' };
    });
}

function ranOnDev(r: LoaderRun): void {
  expect(r.code, `the loader ends 0\n${r.stderr.slice(-400)}`).toBe(0);
  const all = logins(r);
  expect(all.length, 'the loader exported at least one login (so these tests cannot pass empty)').toBeGreaterThan(0);
  // Guards on the fake itself: if these go, the mixed-case catch is gone.
  expect(all.filter((l) => !/[A-Z]/.test(l.address) || !l.address.includes('+')).map((l) => l.prefix), "every exported address is the fake's mixed-case '+' one").toEqual([]);
}

test.describe('NH-447 · Hide the dev test sign-in addresses in the public run logs', () => {
  test('AC-1 Every exported E2E_<X>_EMAIL has its own mask line, exactly that string, case for case', async () => {
    once();
    const r = dev();
    ranOnDev(r);
    const lines = r.stdout.split('\n');
    const masks = lines.filter((l) => l.startsWith(MASK)).map((l) => l.slice(MASK.length));
    for (const { prefix, address } of logins(r)) {
      const near = masks.filter((m) => m !== address && m.toLowerCase().includes(address.toLowerCase().split('@')[0]!.toLowerCase()));
      expect.soft(lines.includes(`${MASK}${address}`), `${prefix}_EMAIL is masked with exactly the exported value (whole line, same case)${near.length ? `; a different mask was printed for it: ${near.length} line(s) with another case or extra text` : ''}`).toBe(true);
    }
  });

  test('AC-2 No address or password appears anywhere in what the loader prints, except in its own mask line (any case)', async () => {
    once();
    const r = dev();
    ranOnDev(r);
    const all = logins(r);
    const own = new Set(all.flatMap((l) => [`${MASK}${l.address}`, `${MASK}${l.password}`]));
    const printed = `${r.stdout}\n${r.stderr}`.split('\n').filter((l) => !own.has(l)).join('\n').toLowerCase();
    for (const { prefix, address, password } of all) {
      expect.soft(printed.includes(address.toLowerCase()), `${prefix}_EMAIL's value is printed outside its mask line`).toBe(false);
      expect.soft(printed.includes(encodeURIComponent(address).toLowerCase()), `${prefix}_EMAIL's value is printed URL-encoded`).toBe(false);
      expect.soft(password !== '' && printed.includes(password.toLowerCase()), `${prefix}_PASSWORD's value is printed outside its mask line`).toBe(false);
    }
  });

  test("AC-3 Each login's address and password are masked before that login's lines are written to $GITHUB_ENV", async () => {
    once();
    const r = dev();
    ranOnDev(r);
    expect(r.events.some((e) => e.k === 'env'), 'the fake saw the loader write $GITHUB_ENV (open() or io.open())').toBe(true);
    for (const { prefix, address, password } of logins(r)) {
      const written = writtenAt(r.events, prefix, [address, password]);
      expect.soft(written, `${prefix}: its lines reach $GITHUB_ENV`).toBeGreaterThanOrEqual(0);
      for (const [what, value] of [['address', address], ['password', password]] as const) {
        const masked = maskedAt(r.events, value);
        expect.soft(masked, `${prefix}: its ${what} mask line is printed`).toBeGreaterThanOrEqual(0);
        expect.soft(masked >= 0 && written >= 0 && masked < written, `${prefix}: its ${what} is masked before its lines are written (mask at step ${masked}, written at step ${written})`).toBe(true);
      }
    }
  });

  test('AC-4 Outside pepla-dev it still refuses before it reads, prints or writes anything', async () => {
    once();
    const other = '123456789012';
    expect(other).not.toBe(DEV_ACCOUNT);
    const r = runLoader(other);
    expect.soft(r.code, 'outside pepla-dev it refuses').not.toBe(0);
    expect.soft(r.requested, 'it reads no secret').toEqual([]);
    expect.soft(r.envText, 'it writes nothing to $GITHUB_ENV').toBe('');
    expect.soft(r.events.filter((e) => e.k === 'env').length, 'not even an empty write').toBe(0);
    expect.soft(r.stdout, 'it prints nothing on stdout (no mask line)').toBe('');
    expect.soft(r.stderr.includes(MASK), 'and no mask line on stderr').toBe(false);
  });
});
