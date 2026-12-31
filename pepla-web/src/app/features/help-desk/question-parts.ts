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
export const wordsProblem = (w: string) => (!w.trim() ? 'This is required' : [...w.trim()].length > MOST ? 'This is too long' : null);

/** The messages, cut after each one that has files (NH-468). */
export function grouped<M extends { files?: unknown[] }>(messages: M[], events: TimelineEvent[]): { events: TimelineEvent[]; last: M | null }[] {
  const out: { events: TimelineEvent[]; last: M | null }[] = [];
  let run: TimelineEvent[] = [];
  messages.forEach((m, i) => { run.push(events[i]!); if (m.files?.length) { out.push({ events: run, last: m }); run = []; } });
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
