import { formatDate } from '../../ds';
import type { RevealAnswer } from './record.service';

/**
 * The words of a Show, for every page that shows a Hidden value of a person's record (HR's record page and an employee's My details):
 * bank account as "bank · branch · type · account number" with blank parts left out, salary as "CTC per month R 32 000.00 · From 1 Sep 2026".
 */
export const PERIOD: Record<string, string> = { month: 'CTC per month', annum: 'CTC per annum' };

export const day = (iso: string) => formatDate(`${iso}T12:00:00`, { year: true });
/** The money sign: R for rand (or nothing said), else the code. */
export const sign = (currency: string | null | undefined) => (!currency || currency === 'ZAR' ? 'R' : currency);
export const rands = (v: string) => { const [w = '0', c = '00'] = v.split('.'); return `${w.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}.${c}`; };

/** What the page shows after a Show. `fallbackCurrency` is the one the record already held, when the answer names none. */
export function revealText(a: RevealAnswer, fallbackCurrency: string | null): string {
  if (a.field === 'bank_account') return [a.bank, a.branch, a.type, a.account_number].filter(Boolean).join(' · ');
  if (a.field === 'salary') {
    const order = (p: string) => (p === 'month' ? 0 : p === 'annum' ? 1 : 2);
    const lines = [...(a.amounts ?? [])].sort((x, y) => order(x.period) - order(y.period)).map((m) => `${PERIOD[m.period] ? PERIOD[m.period] + ' ' : ''}${sign(a.currency ?? fallbackCurrency)} ${rands(m.value)}`);
    if (a.effective_from) lines.push(`From ${day(a.effective_from)}`);
    return lines.join(' · ');
  }
  if (!a.value) throw new Error('no value');
  return a.value;
}
