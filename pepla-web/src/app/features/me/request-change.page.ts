import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PpButton, PpCard, PpDatePicker, PpField, PpFileUpload, PpInlineMessage, PpPageHeader, PpRadioGroup, PpTextField } from '../../ds';
import type { RequestType } from '../../core/people/my-requests.service';
import { SendRequest } from './send-request';

type Kind = Exclude<RequestType, 'bank_account'>;
const CHOICES: { value: Kind; label: string; proof: string }[] = [
  { value: 'legal_name', label: 'Legal name', proof: 'Marriage certificate or ID' },
  { value: 'id_number', label: 'ID number', proof: 'ID document' },
  { value: 'tax_number', label: 'Tax number', proof: 'SARS letter' },
  { value: 'date_of_birth', label: 'Date of birth', proof: 'ID document' },
];
const iso = (d: Date | null) => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '');

/** NH-373 step C (D-373.28): Request a change, built from the same parts as Change bank account. Bank changes stay on /me/bank. */
@Component({
  selector: 'app-request-change',
  imports: [RouterLink, PpButton, PpCard, PpDatePicker, PpField, PpFileUpload, PpInlineMessage, PpPageHeader, PpRadioGroup, PpTextField],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <div><a ppButton appearance="subtle" size="large" routerLink="/me">Back to My details</a></div>
      <pp-page-header heading="Request a change" />
      <pp-card>
        <div class="pp-stack pp-gap-200">
          <pp-field label="What do you want to change?" group="radio">
            <pp-radio-group [options]="options()" [value]="kind()" (valueChange)="choose($any($event))" />
          </pp-field>
          @switch (kind()) {
            @case ('legal_name') {
              <pp-field label="First name" [error]="problems()['first_name']"><input ppTextField autocomplete="off" [value]="first()" (input)="first.set(val($event))" /></pp-field>
              <pp-field label="Last name" [error]="problems()['last_name']"><input ppTextField autocomplete="off" [value]="last()" (input)="last.set(val($event))" /></pp-field>
            }
            @case ('id_number') {
              <pp-field label="ID number" [error]="problems()['id_number']"><input ppTextField inputmode="numeric" autocomplete="off" [value]="num()" (input)="num.set(val($event))" /></pp-field>
            }
            @case ('tax_number') {
              <pp-field label="Tax number" [error]="problems()['tax_number']"><input ppTextField inputmode="numeric" autocomplete="off" [value]="num()" (input)="num.set(val($event))" /></pp-field>
            }
            @case ('date_of_birth') {
              <pp-field label="Date of birth" [error]="problems()['date_of_birth']"><pp-date-picker [(value)]="dob" /></pp-field>
            }
          }
          @if (choice(); as c) {
            <pp-field [label]="c.proof" group="list" [error]="uploadError()">
              <pp-file-upload button="Take a photo or choose a file" accept="application/pdf,image/jpeg,image/png" [large]="true" (files)="pick($event)" />
            </pp-field>
            @if (proof(); as p) { <p class="pp-text">{{ p.file_name }} · uploaded</p> }
          }
          @if (message(); as m) { <pp-inline-message tone="error" role="alert">{{ m }}</pp-inline-message> }
          <div><button ppButton appearance="primary" size="large" type="button" [disabled]="!ready()" (click)="send()">Send to HR</button></div>
        </div>
      </pp-card>
      <pp-card heading="After you send it" [level]="2">
        <ul class="pp-stack pp-gap-100">@for (l of w.after; track l) { <li>{{ l }}</li> }</ul>
      </pp-card>
    </div>
  `,
})
export class RequestChangePage extends SendRequest {
  protected readonly kind = signal<Kind | null>(null);
  protected readonly waiting = signal<string[]>([]);
  protected readonly first = signal('');
  protected readonly last = signal('');
  protected readonly num = signal('');
  protected readonly dob = signal<Date | null>(null);
  protected readonly choice = computed(() => CHOICES.find((c) => c.value === this.kind()) ?? null);
  protected readonly options = computed(() => CHOICES.map((c) => ({ value: c.value, label: c.label, ...(this.waiting().includes(c.value) ? { disabled: true, description: 'Waiting for HR' } : {}) })));

  constructor() {
    super();
    void this.svc.list().then((l) => this.waiting.set(l.filter((r) => r.status === 'waiting').map((r) => r.request_type)), () => undefined);
  }
  protected choose(k: Kind): void { this.kind.set(k); this.num.set(''); this.proof.set(null); this.uploadError.set(null); this.problems.set({}); this.message.set(null); }
  protected type(): RequestType { return this.kind()!; }
  protected value(): Record<string, string> {
    switch (this.kind()) {
      case 'legal_name': return { first_name: this.first(), last_name: this.last() };
      case 'id_number': return { id_number: this.num() };
      case 'tax_number': return { tax_number: this.num() };
      default: return { date_of_birth: iso(this.dob()) };
    }
  }
  protected filled(): boolean {
    switch (this.kind()) {
      case 'legal_name': return this.first().trim() !== '' && this.last().trim() !== '';
      case 'id_number': case 'tax_number': return this.num().trim() !== '';
      case 'date_of_birth': return !!this.dob();
      default: return false;
    }
  }
  protected openWords() { return this.w.sendFailed; }
}
