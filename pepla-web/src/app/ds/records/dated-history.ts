import { ChangeDetectionStrategy, Component, Directive, TemplateRef, computed, contentChild, inject, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { formatDate } from '../format';
import { PpLozenge } from '../status/lozenge';

export interface DatedLine {
  /** First day, as "2026-09-01". */
  start: string;
  /** Last day, as "2026-08-31". Leave out for a line that has not ended. */
  end?: string;
  title: string;
  /** "Sales · Promotion". */
  meta?: string;
}

/** What a line holds at its end, such as a Hidden salary: `<ng-template ppDatedValue let-line let-i="index">`. */
@Directive({ selector: 'ng-template[ppDatedValue]' })
export class PpDatedValue { readonly ref = inject(TemplateRef); }

const day = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };

/**
 * Dated lines, newest start first, such as job and pay history. "Current" marks the line that holds today and "Upcoming" a line that
 * starts later. The part shows what it is given and does not enforce the data rules.
 * `<pp-dated-history label="Job history" today="2026-12-11" [lines]="lines" />`
 * Spec: records/dated-history.md
 */
@Component({
  selector: 'pp-dated-history',
  imports: [NgTemplateOutlet, PpLozenge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ol class="pp-dated-history" [attr.aria-label]="label()">
      @for (l of rows(); track l.line; let i = $index) {
        <li class="pp-dated-line">
          <span class="pp-dated-line__range">{{ l.range }}</span>
          <span class="pp-dated-line__body"><span class="pp-dated-line__title">{{ l.line.title }}</span>@if (l.line.meta) { <span class="pp-dated-line__meta">{{ l.line.meta }}</span> }</span>
          @if (value(); as v) { <span class="pp-dated-line__value"><ng-container [ngTemplateOutlet]="v.ref" [ngTemplateOutletContext]="{ $implicit: l.line, index: i }" /></span> }
          @if (l.state === 'current') { <pp-lozenge class="pp-dated-line__status" status="success" icon="circle-check">Current</pp-lozenge> }
          @else if (l.state === 'upcoming') { <pp-lozenge class="pp-dated-line__status" status="information" icon="info">Upcoming</pp-lozenge> }
        </li>
      }
    </ol>
  `,
})
export class PpDatedHistory {
  readonly label = input.required<string>();
  readonly lines = input.required<DatedLine[]>();
  /** Today in SAST as "2026-12-11". An input so a test can set it. */
  readonly today = input.required<string>();
  protected readonly value = contentChild(PpDatedValue);
  protected readonly rows = computed(() => {
    const today = this.today();
    const full = (iso: string) => formatDate(day(iso), { year: true });
    return [...this.lines()].sort((a, b) => (a.start < b.start ? 1 : a.start > b.start ? -1 : 0)).map((line) => ({
      line,
      range: line.end ? `${full(line.start)} to ${full(line.end)}` : `From ${full(line.start)}`,
      state: line.start > today ? 'upcoming' : line.end && line.end < today ? 'past' : 'current',
    }));
  });
}
