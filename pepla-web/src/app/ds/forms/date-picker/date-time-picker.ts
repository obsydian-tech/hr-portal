// A day and a time in one field: the date picker's calendar plus a Time list.
// Spec: forms/date-picker.md "Date and time". Value { date: a local calendar day, time: "HH:MM" }.
import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, inject, input, output, signal, untracked, effect } from '@angular/core';
import { OverlayModule, type ConnectedPosition } from '@angular/cdk/overlay';
import { PpField } from '../field';
import { PpIcon } from '../../core/icon';
import { PpButton } from '../../actions/button';
import { PpValueControl, uid, valueAccessor } from '../../util';
import { formatDate, isoDate } from '../../format';
import { dateProblem, parseDate } from './date-picker';

export type DateTime = { date: Date | null; time: string | null };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = [['Mo', 'Monday'], ['Tu', 'Tuesday'], ['We', 'Wednesday'], ['Th', 'Thursday'], ['Fr', 'Friday'], ['Sa', 'Saturday'], ['Su', 'Sunday']];
const DAY = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const addMonths = (d: Date, n: number) => {
  const target = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  return new Date(target.getFullYear(), target.getMonth(), Math.min(d.getDate(), last));
};
const same = (a: Date | null | undefined, b: Date | null | undefined) => !!a && !!b && a.getTime() === DAY(b).getTime();
const longLabel = (d: Date) => `${WEEKDAYS[(d.getDay() + 6) % 7][1]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
const pad = (n: number) => String(n).padStart(2, '0');
export const WT1 = 'Enter the date and time like this: 23 Nov 2026, 10:00.';
export const WT2 = 'Choose a time from the list, in 15-minute steps.';
const WEEKDAY_WORD = /^(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\.?,?\s+/i;

/** Splits "Tue 24 Nov 2026, 10:00" into the date text and the time ("HH:MM", or null when none was typed, or 'bad'). */
export function splitDateTime(text: string): { day: string; time: string | null | 'bad' } {
  let t = text.trim().replace(WEEKDAY_WORD, '');
  const m = t.match(/^(.*?)[,\s]+(\d{1,2}):(\d{2})$/);
  if (!m) return { day: t.replace(/,\s*$/, ''), time: null };
  const h = +m[2], mi = +m[3];
  if (h > 23 || mi > 59) return { day: m[1], time: 'bad' };
  return { day: m[1], time: `${pad(h)}:${pad(mi)}` };
}

@Component({
  selector: 'pp-date-time-picker',
  imports: [OverlayModule, PpIcon, PpButton],
  providers: [valueAccessor(() => PpDateTimePicker)],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // date-picker.md: on a phone the panel opens as a bottom sheet; the Time list sits under the calendar and scrolls inside itself.
  styles: [`@media (max-width: 767px) { .pp-date-picker__panel--with-time { position: fixed; left: 0; right: 0; bottom: 0; width: auto; max-width: none; max-height: 85dvh; overflow-y: auto; border-radius: var(--radius-large) var(--radius-large) 0 0; } }`],
  template: `
    <div class="pp-text-field" cdkOverlayOrigin #origin="cdkOverlayOrigin">
      <input class="pp-text-field__input" type="text" autocomplete="off"
             [id]="field?.controlId" [attr.aria-describedby]="field?.describedBy()" [attr.aria-invalid]="field?.invalid() || invalid() ? 'true' : null"
             [attr.required]="field?.required() ? '' : null" [disabled]="disabled()" [readOnly]="readonly()" [value]="text()"
             (input)="typed.set($any($event.target).value)" (blur)="commitTyped($any($event.target))" (keydown.enter)="commitTyped($any($event.target))" (keydown)="inputKey($event)" />
      @if (!readonly()) {
      <button class="pp-text-field__action" type="button" [disabled]="disabled()" aria-haspopup="dialog" [attr.aria-expanded]="open()"
              [attr.aria-label]="'Choose ' + (fieldLabel() || 'a date and time')" (click)="toggle()"><svg ppIcon="calendar-days" /></button>
      }
    </div>
    <ng-template cdkConnectedOverlay [cdkConnectedOverlayOrigin]="origin" [cdkConnectedOverlayOpen]="open()" cdkConnectedOverlayUsePopover="inline" [cdkConnectedOverlayPush]="true" [cdkConnectedOverlayPositions]="positions"
                 (overlayOutsideClick)="close(false)" (detach)="close(false)">
      <div class="pp-date-picker__panel pp-date-picker__panel--with-time" role="dialog" aria-modal="false" [attr.aria-labelledby]="id + '-title'" (keydown.escape)="close(true); $event.stopPropagation()">
        <div class="pp-date-picker__calendar">
          <div class="pp-date-picker__header">
            <button class="pp-date-picker__nav" type="button" [disabled]="!canGo(-1)" [attr.aria-label]="'Previous month, ' + monthName(-1)" (click)="go(-1)"><svg ppIcon="chevron-left" /></button>
            <div class="pp-date-picker__title" [id]="id + '-title'" aria-live="polite">{{ monthName(0) }}</div>
            <button class="pp-date-picker__nav" type="button" [disabled]="!canGo(1)" [attr.aria-label]="'Next month, ' + monthName(1)" (click)="go(1)"><svg ppIcon="chevron-right" /></button>
          </div>
          <div class="pp-date-picker__grid" role="grid" [attr.aria-labelledby]="id + '-title'" (keydown)="key($event)">
            <div role="row">
              @for (w of weekdays; track w[0]) { <div class="pp-date-picker__weekday" role="columnheader"><abbr [title]="w[1]">{{ w[0] }}</abbr></div> }
            </div>
            @for (week of weeks(); track $index) {
              <div role="row">
                @for (d of week; track d.getTime()) {
                  <div class="pp-date-picker__cell" role="gridcell">
                    <button class="pp-date-picker__day" type="button" [id]="id + '-' + iso(d)"
                            [class.pp-date-picker__day--outside]="d.getMonth() !== focus().getMonth()" [class.pp-date-picker__day--today]="isToday(d)"
                            [attr.aria-current]="isToday(d) ? 'date' : null" [attr.aria-pressed]="isSelected(d) ? 'true' : null"
                            [attr.aria-label]="label(d)" [disabled]="!allowed(d)" [tabIndex]="same(d, focus()) ? 0 : -1"
                            (click)="chooseDay(d)">{{ d.getDate() }}</button>
                  </div>
                }
              </div>
            }
          </div>
          <div class="pp-date-picker__footer">
            <span>{{ note() }}</span>
            @if (allowed(today)) { <button ppButton appearance="link" size="small" type="button" (click)="chooseDay(today)">Today</button> }
          </div>
        </div>
        <div class="pp-date-picker__times" role="listbox" aria-label="Time" [id]="id + '-times'" (keydown)="listKey($event)">
          @for (t of times(); track t) {
            <button class="pp-date-picker__time" type="button" role="option" [id]="id + '-t-' + t.replace(':', '')"
                    [attr.aria-selected]="t === value()?.time ? 'true' : 'false'" [tabIndex]="t === activeTime() ? 0 : -1"
                    (click)="chooseTime(t)">{{ t }}</button>
          }
        </div>
      </div>
    </ng-template>
  `,
  host: { class: 'pp-date-picker' },
})
export class PpDateTimePicker extends PpValueControl<DateTime | null> {
  readonly times = input<string[]>([]);
  readonly min = input<Date>();
  readonly max = input<Date>();
  readonly note = input('');
  readonly readonly = input(false);
  readonly problem = output<string | null>();
  protected readonly field = inject(PpField, { optional: true });
  private readonly injector = inject(Injector);
  private readonly host = inject(ElementRef);
  protected readonly id = uid('pp-dt');
  protected readonly positions: ConnectedPosition[] = [
    { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top' },
    { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom' },
  ];
  protected readonly weekdays = WEEKDAYS;
  protected readonly today = DAY(new Date());
  protected readonly same = same;
  protected readonly iso = (d: Date) => isoDate(d);
  protected readonly open = signal(false);
  protected readonly typed = signal<string | null>(null);
  protected readonly focus = signal(this.today);
  protected readonly activeTime = signal<string | null>(null);
  protected readonly text = computed(() => {
    const t = this.typed();
    if (t !== null) return t;
    const v = this.value();
    if (!v?.date) return '';
    return formatDate(v.date, { year: true, weekday: true }) + (v.time ? `, ${v.time}` : '');
  });
  protected readonly fieldLabel = computed(() => this.field?.label().toLowerCase() ?? '');

  constructor() {
    super();
    effect(() => { const v = this.value(); const ts = this.times(); untracked(() => this.activeTime.set(v?.time && ts.includes(v.time) ? v.time : ts[0] ?? null)); });
  }

  protected readonly weeks = computed(() => {
    const f = this.focus();
    const first = new Date(f.getFullYear(), f.getMonth(), 1);
    let d = addDays(first, -((first.getDay() + 6) % 7));
    const out: Date[][] = [];
    while (out.length < 6 && (out.length === 0 || d.getMonth() === f.getMonth())) {
      out.push(Array.from({ length: 7 }, (_, i) => addDays(d, i)));
      d = addDays(d, 7);
    }
    return out;
  });
  protected monthName(offset: number) {
    const m = addMonths(new Date(this.focus().getFullYear(), this.focus().getMonth(), 1), offset);
    return `${MONTHS[m.getMonth()]} ${m.getFullYear()}`;
  }
  protected isToday(d: Date) { return same(d, this.today); }
  protected isSelected(d: Date) { return same(d, this.value()?.date); }
  protected label(d: Date) { return longLabel(d) + (this.isToday(d) ? ', today' : ''); }
  protected allowed(d: Date) {
    const min = this.min(), max = this.max();
    return (!min || d >= DAY(min)) && (!max || d <= DAY(max));
  }
  protected canGo(offset: number) {
    const f = this.focus();
    const edge = offset < 0 ? new Date(f.getFullYear(), f.getMonth(), 0) : new Date(f.getFullYear(), f.getMonth() + 1, 1);
    return this.allowed(edge);
  }
  protected inputKey(e: KeyboardEvent) {
    if (e.altKey && e.key === 'ArrowDown' && !this.readonly() && !this.disabled()) { e.preventDefault(); if (!this.open()) this.show(); }
  }
  protected toggle() { this.open() ? this.close(false) : this.show(); }
  private show() {
    const v = this.value();
    this.focus.set(this.clamp(v?.date ? DAY(v.date) : this.today));
    this.open.set(true);
    afterNextRender(() => {
      const t = this.activeTime();
      if (t) document.getElementById(`${this.id}-t-${t.replace(':', '')}`)?.scrollIntoView({ block: 'nearest' });
      document.getElementById(`${this.id}-${isoDate(this.focus())}`)?.focus();
    }, { injector: this.injector });
  }
  protected close(returnFocus: boolean) {
    if (!this.open()) return;
    this.open.set(false);
    if (returnFocus) document.getElementById(this.field?.controlId ?? '')?.focus();
  }
  protected go(offset: number) { this.focus.set(this.clamp(addMonths(this.focus(), offset))); }
  protected chooseDay(d: Date) {
    if (!this.allowed(d)) return;
    const time = this.value()?.time ?? null;
    this.typed.set(null);
    this.set({ date: DAY(d), time });
    this.problem.emit(null);
    this.focus.set(DAY(d));
    if (time) this.close(true);
    else afterNextRender(() => document.getElementById(`${this.id}-t-${(this.activeTime() ?? '').replace(':', '')}`)?.focus(), { injector: this.injector });
  }
  protected chooseTime(t: string) {
    const date = this.value()?.date ?? null;
    this.typed.set(null);
    this.set({ date, time: t });
    this.activeTime.set(t);
    this.problem.emit(null);
    if (date) this.close(true);
    else afterNextRender(() => document.getElementById(`${this.id}-${isoDate(this.focus())}`)?.focus(), { injector: this.injector });
  }
  protected commitTyped(el?: HTMLInputElement) {
    this.read();
    // The text may equal what the field showed before ("Fri …" read as "Tue …"): write it back so the field shows it.
    if (el && this.typed() === null) el.value = this.text();
  }
  private read() {
    const t = this.typed();
    if (t === null) return;
    if (!t.trim()) { this.typed.set(null); this.set(null); this.problem.emit(null); this.onTouched(); return; }
    const parts = splitDateTime(t);
    const d = parseDate(parts.day);
    if (!d) { const p = dateProblem(parts.day); this.problem.emit(p && /has \d+ days/.test(p) ? p : WT1); }
    else if (!this.allowed(d)) this.problem.emit('Choose a date the calendar allows.');
    else if (parts.time === 'bad' || (parts.time !== null && !this.times().includes(parts.time))) this.problem.emit(WT2);
    else { this.typed.set(null); this.set({ date: d, time: parts.time }); this.problem.emit(null); }
    this.onTouched();
  }
  protected key(e: KeyboardEvent) {
    const f = this.focus();
    const moves: Record<string, () => Date> = {
      ArrowLeft: () => addDays(f, -1), ArrowRight: () => addDays(f, 1), ArrowUp: () => addDays(f, -7), ArrowDown: () => addDays(f, 7),
      Home: () => addDays(f, -((f.getDay() + 6) % 7)), End: () => addDays(f, 6 - ((f.getDay() + 6) % 7)),
      PageUp: () => addMonths(f, e.shiftKey ? -12 : -1), PageDown: () => addMonths(f, e.shiftKey ? 12 : 1),
    };
    if (!moves[e.key]) return;
    e.preventDefault();
    this.focus.set(this.clamp(moves[e.key]()));
    afterNextRender(() => document.getElementById(`${this.id}-${isoDate(this.focus())}`)?.focus(), { injector: this.injector });
  }
  protected listKey(e: KeyboardEvent) {
    const ts = this.times();
    const i = Math.max(0, ts.indexOf(this.activeTime() ?? ''));
    const to: Record<string, number> = { ArrowDown: Math.min(ts.length - 1, i + 1), ArrowUp: Math.max(0, i - 1), Home: 0, End: ts.length - 1 };
    if (!(e.key in to)) return;
    e.preventDefault();
    const t = ts[to[e.key]];
    this.activeTime.set(t);
    afterNextRender(() => document.getElementById(`${this.id}-t-${t.replace(':', '')}`)?.focus(), { injector: this.injector });
  }
  private clamp(d: Date) {
    const min = this.min(), max = this.max();
    if (min && d < DAY(min)) return DAY(min);
    if (max && d > DAY(max)) return DAY(max);
    return d;
  }
}
