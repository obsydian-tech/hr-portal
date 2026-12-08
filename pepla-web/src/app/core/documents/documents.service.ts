import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';
import { ROLE, rolesOf } from '../roles';
import { toWaitingList, type ApiWaitingDocuments, type WaitingList } from './documents-to-check';

/**
 * Reads the documents waiting for an HR decision (GET /v1/verifications?waiting=true, signed in as HR).
 * It is the only call the Documents to check page makes and it reaches no AI route.
 *
 * It also keeps the last count in memory for the sidebar: HR home and the employee page must not call
 * the list, so the number shows once the list has loaded and stays until sign out.
 */
@Injectable({ providedIn: 'root' })
export class DocumentsService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  private readonly waiting = signal<number | null>(null);
  /** The number waiting as of the last time the list loaded; null before that. */
  readonly waitingCount = this.waiting.asReadonly();
  /** NH-260: the frame's one read per sign-in has started; the list has answered since sign-in; which sign-in. */
  private started = false;
  private listAnswered = false;
  private signIn = 0;

  /** NH-260: the HR frame asks once per sign-in, for hr_staff only. A failed read shows nothing; the list's total always wins. */
  countOnce(): void {
    if (this.started || !rolesOf(this.auth.user()?.groups).roles.includes(ROLE.hrStaff)) return;
    this.started = true;
    const mine = this.signIn;
    void (async () => {
      try {
        const token = await this.auth.idToken();
        if (!token) return;
        const headers = new HttpHeaders({ Authorization: `Bearer ${token}` });
        const answer = await firstValueFrom(
          this.http.get<ApiWaitingDocuments>(`${environment.documentUploadApiUrl}/v1/verifications?waiting=true`, { headers }),
        );
        if (mine === this.signIn && !this.listAnswered) this.waiting.set(toWaitingList(answer).total);
      } catch { /* rule 4: no number, no message */ }
    })();
  }

  async loadWaiting(): Promise<WaitingList> {
    const token = await this.auth.idToken();
    if (!token) throw new Error('not signed in');
    const headers = new HttpHeaders({ Authorization: `Bearer ${token}` });
    const answer = await firstValueFrom(
      this.http.get<ApiWaitingDocuments>(`${environment.documentUploadApiUrl}/v1/verifications?waiting=true`, { headers }),
    );
    const list = toWaitingList(answer);
    this.waiting.set(list.total);
    this.listAnswered = true;
    return list;
  }

  /** HR decided one document: the count in the sidebar goes down by one, when the list has loaded. */
  decided(): void {
    this.waiting.update((n) => (n === null ? null : Math.max(0, n - 1)));
  }

  /** Forget the count, for when someone signs out. */
  forget(): void {
    this.started = false;
    this.listAnswered = false;
    this.signIn++;
    this.waiting.set(null);
  }
}
