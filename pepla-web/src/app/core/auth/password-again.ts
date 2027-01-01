import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, model, output, signal } from '@angular/core';
import { PpButton, PpField, PpInlineMessage, PpModalDialog, PpModalFooter, PpPassword } from '../../ds';
import { OFFLINE_SIGNED_IN, SIGN_IN_MESSAGES, type SignInProblem } from './auth.messages';
import { AuthService } from './auth.service';

/** NH-558: asks for the password again, then hands `run` a sign-in token for one call. The password and the token live in memory only. */
@Component({
  selector: 'app-password-again',
  imports: [PpButton, PpField, PpInlineMessage, PpModalDialog, PpModalFooter, PpPassword],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-modal-dialog [open]="open()" [heading]="heading()" (closed)="cancel()">
      <form class="pp-stack pp-gap-200" novalidate (submit)="$event.preventDefault(); confirm()">
        <p class="pp-text">{{ line() }}</p>
        <pp-field label="Your password" [error]="error()"><pp-password autocomplete="current-password" [required]="true" [value]="password()" (valueChange)="password.set($event ?? '')" /></pp-field>
        @if (problem(); as p) { <pp-inline-message tone="error" role="alert">{{ p }}</pp-inline-message> }
      </form>
      <pp-modal-footer>
        <button ppButton type="button" (click)="cancel()">Cancel</button>
        <button ppButton appearance="primary" type="button" [busy]="busy()" (click)="confirm()">{{ action() }}</button>
      </pp-modal-footer>
    </pp-modal-dialog>
  `,
})
export class PasswordAgain {
  private readonly auth = inject(AuthService);
  readonly open = model(false);
  readonly heading = input.required<string>();
  readonly line = input.required<string>();
  readonly action = input.required<string>();
  /** The one call. Answers 'password' when the server asks for the password again. */
  readonly run = input.required<(idToken: string) => Promise<'done' | 'password'>>();
  readonly cancelled = output<void>();
  protected readonly password = signal('');
  protected readonly error = signal<string | null>(null);
  protected readonly problem = signal<string | null>(null);
  protected readonly busy = signal(false);
  private turn = 0;

  constructor() { inject(DestroyRef).onDestroy(() => { this.turn++; this.password.set(''); }); }

  protected cancel(): void {
    if (this.sending) { this.open.set(false); return; }
    this.turn++;
    this.reset();
    this.open.set(false);
    this.cancelled.emit();
  }
  private sending = false;
  private reset(): void { this.password.set(''); this.error.set(null); this.problem.set(null); this.busy.set(false); }

  protected async confirm(): Promise<void> {
    if (this.busy()) return;
    this.problem.set(null);
    this.error.set(this.password() ? null : SIGN_IN_MESSAGES.noPassword);
    if (this.error()) return;
    const turn = ++this.turn;
    this.busy.set(true);
    const check = await this.auth.checkPassword(this.password());
    if (turn !== this.turn) { if (check.ok) void check.drop(); return; }
    this.password.set('');
    if (!check.ok) {
      this.busy.set(false);
      if (check.problem === 'wrong') this.error.set('Password is incorrect.'); else this.problem.set(words(check.problem));
      return;
    }
    this.sending = true;
    try {
      const after = await this.run()(check.idToken);
      this.reset();
      if (after === 'password') { this.error.set(SIGN_IN_MESSAGES.noPassword); this.open.set(true); } else this.open.set(false);
    } finally {
      this.sending = false;
      void check.drop();
    }
  }
}
/** After sign-in no line names the product (W-388.2), so no connection reads as on the other signed-in pages. */
const words = (p: SignInProblem) => (p === 'offline' ? OFFLINE_SIGNED_IN : SIGN_IN_MESSAGES[p]);
