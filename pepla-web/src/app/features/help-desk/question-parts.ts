import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import type { Readers } from '../../core/help-desk-ask.service';
import { PpInlineMessage, type TimelineEvent } from '../../ds';

/** NH-465 (HD-08), what the four pages share. */
export const CHANGED = 'This page has changed. Check it and send it again.';
export const NOT_SENT = 'This could not be sent. Your changes are still here. Try again.';
export const MOST = 4000;
export const errorOf = (e: unknown): { status: number; error?: string; field?: string } => (e instanceof HttpErrorResponse ? { status: e.status, error: e.error?.error, field: e.error?.field } : { status: 0 });
export const newRequest = () => crypto.randomUUID();
/** NH-505: the day's limit on files. Only the server's own answer counts (429 with error DAILY_LIMIT); the number is the server's. */
export const limitOf = (e: unknown): number | null => {
  if (!(e instanceof HttpErrorResponse) || e.status !== 429 || e.error?.error !== 'DAILY_LIMIT') return null;
  const n = e.error?.limit;
  return Number.isInteger(n) && n > 0 ? n : null;
};
export const limitWords = (n: number) => `You have sent ${n} files today. You can send more tomorrow.`;
export const wordsProblem = (w: string) => (!w.trim() ? 'This is required' : [...w.trim()].length > MOST ? 'This is too long' : null);

/** The one line that is new in NH-515. */
export const NOT_A_NUMBER = 'Enter a number, for example 1000';
const BREAKS = /[\u000b\u000c\u0085]/g;
const BREAKS_AND_TABS = /[\t\n\r\u000b\u000c\u0085\u2028\u2029]/g;
const HIDDEN = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\p{Cs}]/gu;
/** Signs nobody sees come along with pasted text and the server refuses them (NH-515): a break stays a break, or a space on one line; the rest goes. */
export const clean = (w: string, oneLine = false): string => (oneLine ? w.replace(BREAKS_AND_TABS, ' ') : w.replace(BREAKS, '\n')).replace(HIDDEN, '').trim();
/** A typed number: "1 000", "1 000,50", "1,000", "1,5" and "1.5". null when it is not one. */
export function numberOf(text: string): number | null {
  const t = clean(text, true);
  if (t.replace(/\D/g, '').length > 15) return null;
  let plain = '';
  if (/^-?[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(t)) plain = t.replaceAll(',', '');
  else if (/^-?([1-9]\d{0,2}(\s\d{3})+|\d+)([.,]\d+)?$|^-?[.,]\d+$/.test(t)) plain = t.replace(/\s/g, '').replace(',', '.');
  const n = plain ? Number(plain) : NaN;
  return n === 0 || (Math.abs(n) >= 0.000001 && Math.abs(n) <= 999_999_999_999_999) ? n : null;
}

/** The messages, cut after each one that has files (NH-468), and after the first when a line stands under it (NH-467). */
export function grouped<M extends { files?: unknown[] }>(messages: M[], events: TimelineEvent[], afterFirst = false): { events: TimelineEvent[]; last: M | null }[] {
  const out: { events: TimelineEvent[]; last: M | null }[] = [];
  let run: TimelineEvent[] = [];
  messages.forEach((m, i) => { run.push(events[i]!); if (m.files?.length || (afterFirst && i === 0)) { out.push({ events: run, last: m.files?.length ? m : null }); run = []; } });
  if (run.length) out.push({ events: run, last: null });
  return out;
}
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const sast = (at: string | number) => new Date(new Date(at).getTime() + 2 * 3_600_000);
const two = (n: number) => String(n).padStart(2, '0');
const thisYear = () => sast(Date.now()).getUTCFullYear();
/** "Monday 11 January", with the year when it is another one. */
export function longDay(at: string | null): string { if (!at) return ''; const d = sast(at); return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${d.getUTCFullYear() === thisYear() ? '' : ` ${d.getUTCFullYear()}`}`; }
export function closedDay(at: string | null): string { if (!at) return ''; const d = sast(at); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; }
export const time = (at: string | null) => { if (!at) return ''; const d = sast(at); return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`; };
/** "Mon 11 Jan, 09:14" */
export function shortMoment(at: string | null): string { if (!at) return ''; const d = sast(at); return `${DAYS[d.getUTCDay()]!.slice(0, 3)} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]!.slice(0, 3)}${d.getUTCFullYear() === thisYear() ? '' : ` ${d.getUTCFullYear()}`}, ${time(at)}`; }
/** An extra answer in words. */
export function said(e: { kind: string; value: unknown }): string {
  if (e.kind === 'yes_no') return e.value ? 'Yes' : 'No';
  if (e.kind === 'date' && typeof e.value === 'string') { const d = new Date(`${e.value}T00:00:00Z`); return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; }
  return String(e.value);
}

@Component({
  selector: 'app-hd-readers', imports: [PpInlineMessage], changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@for (l of lines(); track $index) { <pp-inline-message>{{ l }}</pp-inline-message> }`,
  host: { class: 'pp-stack pp-gap-100' }, styles: ':host { overflow-wrap: anywhere; }',
})
export class HdReaders {
  readonly readers = input.required<Readers>();
  protected readonly lines = computed(() => [...(this.readers().hr ? ['Everyone on the HR team can read this question.'] : []), ...this.readers().names.map((n) => `${n} will read this question.`)]);
}
/** "Mon 11 Jan" and "3 March 2024", South African time (NH-466). */
export const shortDay = (at: string | null): string => shortMoment(at).split(', ')[0] ?? '';
export const todayHere = (): string => sast(Date.now()).toISOString().slice(0, 10);
