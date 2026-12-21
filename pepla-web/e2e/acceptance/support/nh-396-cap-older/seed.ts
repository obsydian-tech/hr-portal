import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Child lock nh-396-cap.1 (NH-396, MT-10 step B, 20 Dec 2026): the dev seed gains a fifth company, company E (limited), for step B's one dev
 * test (LIMITED_TENANT_ID in scripts/ci/seed-dev.py, read from there), with its own card, two Member rows (hr-limited, employee-limited), one
 * invited person and today's and tomorrow's invitation counts. Older seed checks that count companies or employee rows leave out exactly that
 * company; nh-396-cap.spec.ts AC-B10 judges it.
 */
const REPO = resolve(__dirname, '..', '..', '..', '..', '..');

/** Company E's id as seed-dev.py names it, or undefined when the seed has none (before NH-396 step B). */
export function nh396CapLimitedCompany(): string | undefined {
  const seed = readFileSync(join(REPO, 'scripts', 'ci', 'seed-dev.py'), 'utf8');
  return /^LIMITED_TENANT_ID\s*=\s*"(ten_[0-9a-z]{26})"/m.exec(seed)?.[1];
}
/** True for company E's id (and false for anything else, or when the seed has none). */
export const isNh396CapLimitedCompany = (tenantId: unknown): boolean => {
  const id = nh396CapLimitedCompany();
  return !!id && tenantId === id;
};
