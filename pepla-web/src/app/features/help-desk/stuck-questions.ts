import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { HelpDeskSettingsService, type Stuck } from '../../core/help-desk-settings.service';
import { PpButton, PpCard, PpCheckbox, PpSectionMessage } from '../../ds';
import { D } from './desk-words';
import { closedDay } from './question-parts';

/** NH-472: questions nobody can open, on "Open to staff". Only the day each was asked is known here. */
@Component({
  selector: 'app-hd-stuck',
  imports: [PpButton, PpCard, PpCheckbox, PpSectionMessage],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'pp-stack pp-gap-300' },
  template: `
    @if (stuck().limited.length) {
      <pp-card heading="Questions nobody can open" [level]="2"><div class="pp-stack pp-gap-300">
        <p class="pp-text">Everyone who could open them has left or cannot sign in. Choose who in HR may open each one.</p>
        @for (q of stuck().limited; track q.id) {
          <div class="pp-stack pp-gap-150">
            @if (failed() === q.id) { <pp-section-message data-note tone="danger">{{ w.failed }}</pp-section-message> }
            <p class="pp-text">Asked on {{ day(q.asked_on) }}</p>
            @if (stuck().hr_people.length) {
              <fieldset class="pp-stack pp-gap-100"><legend>Who in HR</legend>
                @for (p of stuck().hr_people; track p.person_id) { <pp-checkbox [label]="p.name" [value]="has(q.id, p.person_id)" (valueChange)="tick(q.id, p.person_id, !!$event)" /> }
              </fieldset>
              <div><button ppButton type="button" [disabled]="!ticked()[q.id]?.length" [busy]="busy() === q.id" (click)="save(q.id)">Save changes</button></div>
            }
          </div>
        }
        @if (!stuck().hr_people.length) { <p class="pp-text">Nobody in HR can sign in. Give someone the HR role first.</p> }
      </div></pp-card>
    }
    @for (q of stuck().only_hr; track $index) { <pp-section-message tone="warning">A question asked on {{ day(q.asked_on) }} can only be opened by the person who asked it. Say who answers that topic, or give someone else the HR role.</pp-section-message> }
  `,
  styles: 'fieldset { border: 0; margin: 0; padding: 0; min-width: 0; }',
})
export class StuckQuestions {
  private readonly api = inject(HelpDeskSettingsService);
  readonly stuck = input.required<Stuck>();
  readonly saved = output<void>();
  protected readonly w = D;
  protected readonly day = closedDay;
  protected readonly ticked = signal<Record<string, string[]>>({});
  protected readonly busy = signal<string | null>(null);
  protected readonly failed = signal<string | null>(null);
  protected has(id: string, person: string) { return !!this.ticked()[id]?.includes(person); }
  protected tick(id: string, person: string, on: boolean) {
    this.ticked.update((t) => ({ ...t, [id]: [...(t[id] ?? []).filter((x) => x !== person), ...(on ? [person] : [])] }));
  }
  protected async save(id: string) {
    if (this.busy()) return;
    this.busy.set(id);
    this.failed.set(null);
    const r = await this.api.free(id, this.ticked()[id] ?? []);
    this.busy.set(null);
    if (r.ok) this.saved.emit(); else this.failed.set(id);
  }
}
