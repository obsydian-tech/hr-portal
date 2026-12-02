import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, signal, untracked } from '@angular/core';
import { PpButton, PpSectionMessage } from '../../../ds';
import { HireApi } from '../hire-api';
import { INTERVIEW_WORDS as W } from './interview-words';

/** What the person sees after a press: the summary text, or the one failure line. Never stored (INT-UI-07 rule 13). */
type Shown = { kind: 'answer'; text: string } | { kind: 'failed' } | null;

/**
 * INT-UI-07 step B: "Summarise the notes with Batsi" under the panel scores of a chosen Done interview.
 * One press is one request. The answer is drawn as plain text and lives only in this component: choosing another interview,
 * leaving the tab, a re-read of the interviews or a sign-out removes it, and an answer that arrives after that draws nothing.
 */
@Component({
  selector: 'app-summary-button',
  imports: [PpButton, PpSectionMessage],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-100">
      <div class="pp-inline pp-gap-100"><span><button ppButton icon="sparkles" type="button" [busy]="busy()" (click)="press()">{{ w['button'] }}</button></span><ng-content /></div>
      @switch (shown()?.kind) {
        @case ('answer') { <pp-section-message tone="agent" [heading]="w['heading']!">@for (l of lines(); track $index) { <div class="pp-text">@if (l) { {{ l }} } @else { <br> }</div> }</pp-section-message> }
        @case ('failed') { <pp-section-message tone="danger" [heading]="w['failed']!" /> }
      }
    </div>`,
})
export class SummaryButton {
  readonly interviewId = input.required<string>();
  protected readonly w = W.batsi;
  protected readonly busy = signal(false);
  protected readonly shown = signal<Shown>(null);
  /** One block per line: the design system has no class that keeps a line break, and a text binding alone would fold it. Plain text only. */
  protected lines() { const s = this.shown(); return s?.kind === 'answer' ? s.text.split('\n') : []; }
  private readonly api = inject(HireApi);
  private run = 0;

  constructor() {
    // Another interview chosen: whatever was shown or is still on its way belongs to the old one.
    effect(() => { this.interviewId(); untracked(() => { this.run++; this.busy.set(false); this.shown.set(null); }); });
    inject(DestroyRef).onDestroy(() => { this.run++; });
  }

  protected async press() {
    if (this.busy()) return;
    const run = ++this.run;
    this.busy.set(true);
    this.shown.set(null);
    const r = await this.api.notesSummary(this.interviewId());
    if (run !== this.run) return;
    this.busy.set(false);
    const body = r?.body;
    if (r?.status === 200 && body && typeof body.summary === 'string' && (body.status === 'DONE' || body.status === 'AI_SKIPPED' || body.status === 'AI_OFF')) {
      this.shown.set({ kind: 'answer', text: body.summary });
    } else {
      this.shown.set({ kind: 'failed' });
    }
  }
}
