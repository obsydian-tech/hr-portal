import { inject } from '@angular/core';
import { CompanyName } from './company-name';

/** NH-395 step B (throwaway): the words of a paused company (spec section 7). */
export const PAUSED = {
  staff: 'Your company is paused. You can look at and export your records. To change anything, contact us.',
  employee: 'Changes are switched off for now.',
  outsiderHeading: 'This page is not available',
  outsiderLine: 'Ask the person who sent you the link.',
};
/** True for the server's refusal of a write while paused: 403 { error: "Company paused" }. */
export function pausedRefusal(status: number, body: unknown): boolean {
  return status === 403 && (body as { error?: unknown } | null)?.error === 'Company paused';
}
/** The company's paused flag, as "my company" says it. */
export function usePaused() { return inject(CompanyName).paused; }
