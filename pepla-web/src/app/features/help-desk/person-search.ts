import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { PpAutocomplete, PpField, type Option } from '../../ds';
import { HelpDeskSettingsService, type Found } from '../../core/help-desk-settings.service';
import { W } from './topic-words';

@Component({
  selector: 'app-hd-person-search', imports: [PpAutocomplete, PpField], changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<pp-field [label]="label()" [error]="error()"><pp-autocomplete [placeholder]="search" [busy]="busy()" [suggestions]="options()" (query)="find($event)" [value]="value()" (valueChange)="choose($event)" (input)="picked.emit(null)" /></pp-field>`,
})
export class PersonSearch {
  private readonly api = inject(HelpDeskSettingsService);
  readonly label = input(W.search);
  readonly error = input<string | null>(null);
  readonly value = input<Option | null>(null);
  /** NH-466: somebody who is not offered. */
  readonly without = input<string | null>(null);
  /** NH-467: somebody without a sign-in may be chosen too (a question can be added for them). */
  readonly anyone = input(false);
  readonly picked = output<Found | null>();
  protected readonly search = W.search;
  protected readonly busy = signal(false);
  protected readonly options = signal<Option[]>([]);
  private found: Found[] = [];
  private asked = 0;
  protected async find(q: string) {
    const mine = ++this.asked;
    if (q.length < 2) { this.busy.set(false); return this.options.set([]); }
    this.busy.set(true);
    const list = await this.api.find(q);
    if (mine !== this.asked) return;
    this.busy.set(false);
    this.found = (list ?? []).filter((p) => p.person_id !== this.without());
    this.options.set(this.found.map((p) => ({ value: p.person_id, label: p.name, description: [p.job_title, p.department, p.sign_in ? null : W.noSignIn].filter(Boolean).join(', '), disabled: !p.sign_in && !this.anyone() })));
  }
  protected choose(o: Option | null) { this.picked.emit(o ? this.found.find((p) => p.person_id === o.value) ?? null : null); }
}
