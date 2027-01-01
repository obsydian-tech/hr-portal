import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PpButton, PpCard, PpField, PpFileUpload, PpInlineMessage, PpPageHeader, PpSelect, PpTextField } from '../../ds';
import type { RequestType } from '../../core/people/my-requests.service';
import { PasswordAgain } from '../../core/auth/password-again';
import { SendRequest } from './send-request';
import { W } from './request-words';

/** NH-373 step C (D-373.27): Change bank account, the kit's "Change bank account" screen without the Batsi line (NH-379 puts it back). */
@Component({
  selector: 'app-bank-change',
  imports: [PasswordAgain, RouterLink, PpButton, PpCard, PpField, PpFileUpload, PpInlineMessage, PpPageHeader, PpSelect, PpTextField],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <div><a ppButton appearance="subtle" size="large" routerLink="/me">Back to My details</a></div>
      <pp-page-header heading="Change your bank account" description="HR checks the new account before it is used. Your current account stays in use until then." />
      <pp-card>
        <div class="pp-stack pp-gap-200">
          <pp-field label="Bank" [error]="problems()['bank']"><input ppTextField autocomplete="off" [value]="bank()" (input)="bank.set(val($event))" /></pp-field>
          <pp-field label="Account number" [error]="problems()['account_number']"><input ppTextField inputmode="numeric" autocomplete="off" [value]="account()" (input)="account.set(val($event))" /></pp-field>
          <pp-field label="Account type" [error]="problems()['type']"><pp-select [options]="types" placeholder="Choose" [(value)]="kind" /></pp-field>
          <pp-field label="Bank letter or statement" group="list" [error]="uploadError()">
            <pp-file-upload button="Take a photo or choose a file" accept="application/pdf,image/jpeg,image/png" [large]="true" (files)="pick($event)" />
          </pp-field>
          @if (proof(); as p) { <p class="pp-text">{{ p.file_name }} · uploaded</p> }
          @if (message(); as m) { <pp-inline-message tone="error" role="alert">{{ m }}</pp-inline-message> }
          <div><button ppButton appearance="primary" size="large" type="button" [disabled]="!ready()" (click)="send()">Send to HR</button></div>
        </div>
      </pp-card>
      <pp-card heading="After you send it" [level]="2">
        <ul class="pp-stack pp-gap-100">@for (l of w.after; track l) { <li>{{ l }}</li> }</ul>
      </pp-card>
      <app-password-again [(open)]="asking" heading="Your password" line="We ask again before your bank account changes." action="Send to HR" [run]="withPassword" />
    </div>
  `,
})
export class BankChangePage extends SendRequest {
  protected readonly types = ['Cheque', 'Savings', 'Transmission'].map((t) => ({ value: t, label: t }));
  protected readonly bank = signal('');
  protected readonly account = signal('');
  protected readonly kind = signal<string | null>(null);
  protected readonly asking = signal(false);
  protected readonly withPassword = (idToken: string) => this.post(idToken);
  /** NH-558: a bank change asks for the password first. */
  protected override async send(): Promise<void> { if (this.ready()) this.asking.set(true); }
  protected type(): RequestType { return 'bank_account'; }
  protected value() { return { bank: this.bank(), account_number: this.account(), type: this.kind() ?? '' }; }
  protected filled() { return this.bank().trim() !== '' && this.account().trim() !== '' && !!this.kind(); }
  protected openWords() { return W.bankOpen; }
}
