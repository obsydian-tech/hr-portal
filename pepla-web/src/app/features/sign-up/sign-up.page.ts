import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { environment } from '../../../environments/environment';
import { isEmail } from '../../core/auth/auth.errors';
import { SignUpService, type SignUpField, type StartResult } from '../../core/sign-up/sign-up.service';
import { PpButton, PpCheckbox, PpField, PpForm, PpLink, PpSectionMessage, PpSelect, PpSignInActions, PpSignInPage, PpTextField } from '../../ds';
import { PersonCheck } from './person-check';
import { SIGN_UP_ERRORS, SIGN_UP_MESSAGES } from './sign-up.messages';

const WAIT = 30;

/** NH-396 step C: Get started. A company form, then the 6-digit code. */
@Component({
  selector: 'app-sign-up',
  imports: [FormsModule, PersonCheck, PpSignInPage, PpSignInActions, PpForm, PpField, PpTextField, PpSelect, PpCheckbox, PpButton, PpLink, PpSectionMessage],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (step() === 1) {
      <pp-sign-in-page heading="Create your company account" lead="We'll email you a 6-digit code.">
        <form ppForm aria-label="Create your company account" (ngSubmit)="send()">
          @if (problem(); as p) { <pp-section-message tone="danger">{{ p }}</pp-section-message> }
          <pp-field label="Company name" [error]="errors().companyName">
            <input ppTextField type="text" name="companyName" autocomplete="organization" [ngModel]="companyName()" (ngModelChange)="companyName.set($event)" />
          </pp-field>
          <pp-field label="Country"><pp-select [options]="countries" [value]="country()" (valueChange)="country.set($event ?? 'ZA')" /></pp-field>
          <pp-field label="Your name" [error]="errors().name">
            <input ppTextField type="text" name="name" autocomplete="name" [ngModel]="name()" (ngModelChange)="name.set($event)" />
          </pp-field>
          <pp-field label="Email" help="Any email address works, including Gmail and Outlook." [error]="errors().email">
            <input ppTextField type="email" name="email" autocomplete="email" inputmode="email" autocapitalize="off" spellcheck="false" [ngModel]="email()" (ngModelChange)="email.set($event)" />
          </pp-field>
          <pp-field group="checkbox" [error]="errors().terms">
            <pp-checkbox [value]="terms()" (valueChange)="terms.set(!!$event)">I agree to the <a ppLink role="link" aria-disabled="true" (click)="$event.preventDefault()">terms</a> and the <a ppLink role="link" aria-disabled="true" (click)="$event.preventDefault()">privacy notice</a>.</pp-checkbox>
          </pp-field>
          @if (siteKey) { <app-person-check (answer)="check.set($event)" /> }
          <pp-sign-in-actions><button ppButton appearance="primary" size="large" type="submit" [busy]="busy()">Send me a code</button></pp-sign-in-actions>
        </form>
      </pp-sign-in-page>
    } @else {
      <pp-sign-in-page heading="Enter the code" [lead]="lead()">
        <form ppForm aria-label="Enter the code" (ngSubmit)="confirm()">
          @if (problem(); as p) { <pp-section-message tone="danger">{{ p }}</pp-section-message> }
          <pp-field label="Code" [error]="codeError()">
            <input ppTextField type="text" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" [ngModel]="code()" (ngModelChange)="code.set($event)" />
          </pp-field>
          <button ppButton appearance="link" type="button" [disabled]="left() > 0" (click)="resend()">{{ left() > 0 ? 'Send a new code (' + left() + 's)' : 'Send a new code' }}</button>
          @if (siteKey && asking()) { <app-person-check (answer)="answered($event)" /> }
          <pp-sign-in-actions>
            <button ppButton appearance="primary" size="large" type="submit" [busy]="busy()">Create my company</button>
            <button ppButton appearance="link" type="button" (click)="different()">Use a different email</button>
          </pp-sign-in-actions>
        </form>
      </pp-sign-in-page>
    }
  `,
})
export class SignUpPage implements OnDestroy {
  private readonly api = inject(SignUpService);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly widget = viewChild(PersonCheck);

  protected readonly siteKey = environment.turnstileSiteKey;
  protected readonly countries = [{ value: 'ZA', label: 'South Africa' }, { value: 'ZW', label: 'Zimbabwe' }, { value: 'ZM', label: 'Zambia' }];
  protected readonly step = signal<1 | 2>(1);
  protected readonly companyName = signal('');
  protected readonly country = signal('ZA');
  protected readonly name = signal('');
  protected readonly email = signal('');
  protected readonly terms = signal(false);
  // With no site key the server's test check is asked. A real server refuses it, so the page stays shut rather than open.
  protected readonly check = signal(this.siteKey ? '' : 'test-pass');
  protected readonly code = signal('');
  protected readonly errors = signal<Partial<Record<SignUpField, string>>>({});
  protected readonly codeError = signal<string | null>(null);
  protected readonly problem = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly asking = signal(false);
  protected readonly left = signal(0);
  private timer: ReturnType<typeof setInterval> | null = null;
  private until = 0;

  protected readonly lead = computed(() => `We sent a code to ${this.email().trim()}. If you already have an account, we emailed you about that instead.`);

  ngOnDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  protected async send(): Promise<void> {
    if (this.busy()) return;
    this.problem.set(null);
    const e: Partial<Record<SignUpField, string>> = {};
    if (!this.companyName().trim()) e.companyName = SIGN_UP_ERRORS.companyName;
    if (this.name().trim().split(/\s+/).length < 2) e.name = SIGN_UP_ERRORS.name;
    if (!isEmail(this.email())) e.email = SIGN_UP_ERRORS.email;
    if (!this.terms()) e.terms = SIGN_UP_ERRORS.terms;
    this.errors.set(e);
    if (Object.keys(e).length) return this.focus('[aria-invalid="true"]');
    if (!this.check()) { this.widget()?.ensure(); return this.problem.set(SIGN_UP_MESSAGES.check); }
    const r = await this.start(this.check());
    this.widget()?.again();
    if (r !== 'sent') return this.refused(r);
    this.code.set('');
    this.codeError.set(null);
    this.step.set(2);
    this.startWait();
    this.focus('input[autocomplete="one-time-code"]');
  }

  protected async resend(): Promise<void> {
    if (this.busy() || this.left() > 0 || this.asking()) return;
    this.problem.set(null);
    if (this.siteKey) return this.asking.set(true);
    await this.sendAgain('test-pass');
  }

  protected answered(token: string): void {
    if (token && !this.busy()) void this.sendAgain(token);
  }

  private async sendAgain(token: string): Promise<void> {
    const r = await this.start(token);
    this.asking.set(false);
    if (r !== 'sent') return this.refused(r);
    this.code.set('');
    this.codeError.set(null);
    this.startWait();
    this.focus('input[autocomplete="one-time-code"]');
  }

  protected async confirm(): Promise<void> {
    if (this.busy()) return;
    this.problem.set(null);
    const code = this.code().trim();
    if (!/^\d{6}$/.test(code)) return this.focus('input[autocomplete="one-time-code"]');
    // A new code was asked for but its check has not answered: pressing Create my company ends that ask.
    this.asking.set(false);
    this.busy.set(true);
    const r = await this.api.confirm(this.email(), code);
    this.busy.set(false);
    // The token goes in the part of the address that is never sent to a server.
    if (r.kind === 'created') { await this.router.navigateByUrl(`/set-password#token=${encodeURIComponent(r.token)}`); return; }
    this.codeError.set(r.kind === 'wrong' ? SIGN_UP_MESSAGES.wrong(r.left) : r.kind === 'locked' ? SIGN_UP_MESSAGES.locked : r.kind === 'expired' ? SIGN_UP_MESSAGES.expired : null);
    if (this.codeError()) return this.focus('input[autocomplete="one-time-code"]');
    this.problem.set(r.kind === 'closed' ? SIGN_UP_MESSAGES.closed : r.kind === 'inUse' ? SIGN_UP_MESSAGES.inUse : SIGN_UP_MESSAGES.failed);
  }

  protected different(): void {
    this.step.set(1);
    this.problem.set(null);
    this.asking.set(false);
    if (this.siteKey) this.check.set('');
    this.focus('input[type="email"]');
  }

  private async start(check: string): Promise<StartResult> {
    this.busy.set(true);
    const r = await this.api.start({ companyName: this.companyName(), country: this.country(), name: this.name(), email: this.email(), terms: this.terms() }, check);
    this.busy.set(false);
    return r;
  }

  private refused(r: Exclude<StartResult, 'sent'>): void {
    if (typeof r === 'object') { this.errors.set({ [r.field]: SIGN_UP_ERRORS[r.field as keyof typeof SIGN_UP_ERRORS] }); this.step.set(1); return this.focus('[aria-invalid="true"]'); }
    if (r === 'reserved') { this.errors.set({ companyName: SIGN_UP_MESSAGES.reserved }); this.step.set(1); return this.focus('[aria-invalid="true"]'); }
    this.problem.set(r === 'checkFailed' ? SIGN_UP_MESSAGES.check : r === 'tooMany' ? SIGN_UP_MESSAGES.tooMany : r === 'closed' ? SIGN_UP_MESSAGES.closed : SIGN_UP_MESSAGES.failed);
  }

  private startWait(): void {
    this.until = Date.now() + WAIT * 1000;
    this.left.set(WAIT);
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => {
      const s = Math.max(0, Math.ceil((this.until - Date.now()) / 1000));
      this.left.set(s);
      if (s === 0 && this.timer) { clearInterval(this.timer); this.timer = null; }
    }, 1000);
  }

  private focus(selector: string): void {
    setTimeout(() => this.host.querySelector<HTMLElement>(selector)?.focus());
  }
}
