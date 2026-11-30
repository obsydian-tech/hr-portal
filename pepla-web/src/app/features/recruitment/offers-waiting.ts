import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { AuthService } from '../../core/auth/auth.service';
import { ModulesService } from '../../core/modules.service';
import { PERM, rolesOf } from '../../core/roles';
import { HireApi } from './hire-api';
import type { OfferRow } from './offer-words';

type ListRow = OfferRow & { drafted_by_me?: boolean };

/** NH-327: the offers waiting for this person to approve (not drafted by them), read once for all three shells. */
@Injectable({ providedIn: 'root' })
export class OffersWaiting {
  private readonly auth = inject(AuthService);
  private readonly api = inject(HireApi);
  private readonly modules = inject(ModulesService);
  readonly rows = signal<ListRow[] | null>(null);
  readonly count = signal<number | null>(null);
  private started = false;
  private reads = 0;

  constructor() {
    effect(() => {
      const user = this.auth.user();
      const can = this.can();
      untracked(() => {
        if (!user) { this.forget(); return; }
        if (can && !this.started) { this.started = true; void this.refresh(); }
      });
    });
  }

  can(): boolean {
    const { perms } = rolesOf(this.auth.user()?.groups);
    return perms.includes(PERM.approveOffers) && this.modules.modules().has('recruitment');
  }

  async refresh(): Promise<void> {
    if (!this.can()) return;
    const mine = ++this.reads;
    const out: ListRow[] = [];
    let token: string | undefined;
    for (let n = 0; n < 50; n++) {
      const r = await this.api.call<{ offers?: ListRow[]; nextToken?: string }>('GET', `/v1/offers?state=WAITING_APPROVAL${token ? `&nextToken=${encodeURIComponent(token)}` : ''}`);
      if (!r || r.status !== 200) { if (mine === this.reads) { this.rows.set(null); this.count.set(null); } return; }
      out.push(...(r.body?.offers ?? []).filter((x) => x.state === 'WAITING_APPROVAL' && x.drafted_by_me === false));
      token = r.body?.nextToken;
      if (!token) break;
    }
    if (mine === this.reads) { this.rows.set(out); this.count.set(out.length); }
  }

  forget(): void {
    this.started = false;
    this.reads++;
    this.rows.set(null);
    this.count.set(null);
  }
}
