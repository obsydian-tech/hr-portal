import { Directive, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { MyRequestError, MyRequestsService, type Proof, type RequestType } from '../../core/people/my-requests.service';
import { W } from './request-words';

/** What both request pages share (D-373.27, D-373.28): the file goes up when chosen, then Send makes the request once. */
@Directive()
export abstract class SendRequest {
  protected readonly svc = inject(MyRequestsService);
  private readonly router = inject(Router);
  protected readonly w = W;
  protected readonly proof = signal<Proof | null>(null);
  protected readonly uploading = signal(false);
  protected readonly uploadError = signal<string | null>(null);
  protected readonly problems = signal<Record<string, string>>({});
  protected readonly message = signal<string | null>(null);
  protected readonly sending = signal(false);

  protected abstract type(): RequestType;
  protected abstract value(): Record<string, string>;
  protected abstract filled(): boolean;
  protected abstract openWords(): string;

  protected val(e: Event): string { return (e.target as HTMLInputElement).value; }
  protected ready(): boolean { return this.filled() && !!this.proof() && !this.uploading() && !this.sending(); }

  protected async pick(files: File[]): Promise<void> {
    const file = files[0];
    if (!file) return;
    this.proof.set(null);
    this.uploadError.set(null);
    this.uploading.set(true);
    try {
      this.proof.set(await this.svc.upload(this.type(), file));
    } catch {
      this.uploadError.set(W.uploadFailed);
    } finally {
      this.uploading.set(false);
    }
  }

  protected async send(): Promise<void> { await this.post(); }

  /** The one request. 'password' when the server asks for the password again: what was filled in stays. */
  protected async post(freshToken?: string): Promise<'done' | 'password'> {
    if (!this.ready()) return 'done';
    this.sending.set(true);
    this.problems.set({});
    this.message.set(null);
    try {
      await this.svc.create(this.type(), this.value(), this.proof()!, freshToken);
      await this.router.navigateByUrl('/me');
    } catch (e) {
      const err = e instanceof MyRequestError ? e : new MyRequestError('failed');
      if (err.reason === 'password') return 'password';
      if (err.reason === 'problems') this.problems.set(plain(err.problems));
      else if (err.reason === 'proof') this.uploadError.set(W.proof);
      else if (err.reason === 'same') this.message.set(W.same);
      else if (err.reason === 'open') this.message.set(this.openWords());
      else this.message.set(W.sendFailed);
    } finally {
      this.sending.set(false);
    }
    return 'done';
  }
}

/** Step A answers some bank field problems as codes (NOT_VALID, TOO_LONG) and the spec gives no words for them: a code is never shown, the app's own "Check this" stands in (logged, NH-373 step C). */
const plain = (p: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, /^[A-Z_]+$/.test(v) ? 'Check this' : v]));
