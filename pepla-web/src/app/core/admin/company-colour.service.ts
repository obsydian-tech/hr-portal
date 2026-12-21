import { Injectable, effect, inject, untracked } from '@angular/core';
import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';
import type { CompanyColour } from '../company-name';
import { pausedRefusal } from '../paused';

/** What the admin routes answer for the colour: the stored values, with the hex. */
export type StoredColour = CompanyColour & { hex: string };
export type ColourAnswer = { version: number; colour: StoredColour | null };
export type ColourOutcome =
  | { kind: 'saved'; answer: ColourAnswer }
  | { kind: 'changed'; latest: ColourAnswer }
  | { kind: 'paused' }
  | { kind: 'failed' }
  | { kind: 'dropped' };

function shape(body: unknown): ColourAnswer | null {
  const b = body as { version?: unknown; colour?: unknown } | null;
  if (!b || typeof b !== 'object' || typeof b.version !== 'number') return null;
  const c = b.colour as Partial<StoredColour> | null | undefined;
  const colour = c && typeof c === 'object' && typeof c.hex === 'string' && typeof c.use === 'string' && c.light && c.dark ? (c as StoredColour) : null;
  return { version: b.version, colour };
}

/**
 * NH-392 (MT-06): the company colour on the Administrator's Logo and colour page (GET and PATCH /v1/admin/company/details, the
 * `colour` field). The company is never named: the server finds it from the sign-in. A late answer is used only if the same
 * sign-in is still current; otherwise it is dropped, so it can never paint the next person's frame.
 */
@Injectable({ providedIn: 'root' })
export class CompanyColourService {
  private readonly auth = inject(AuthService);
  private signIn = 0;
  private seen: string | null = this.auth.user()?.sub ?? null;

  constructor() {
    effect(() => {
      const sub = this.auth.user()?.sub ?? null;
      untracked(() => { if (sub !== this.seen) { this.seen = sub; this.signIn++; } });
    });
  }

  private url = () => `${environment.employeesApiUrl}/v1/admin/company/details`;

  /** The stored colour and version, or null when it could not be read (or the sign-in changed meanwhile). */
  async load(): Promise<ColourAnswer | null> {
    const mine = this.signIn;
    try {
      const token = await this.auth.idToken();
      if (!token) return null;
      const res = await fetch(this.url(), { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) return null;
      const answer = shape(await res.json());
      return mine === this.signIn ? answer : null;
    } catch { return null; }
  }

  /** `colour` is six hex characters, or null for the standard colour. Nothing else is ever sent. */
  async save(version: number, colour: string | null): Promise<ColourOutcome> {
    const mine = this.signIn;
    const sub = this.auth.user()?.sub;
    let out: ColourOutcome = { kind: 'failed' };
    try {
      const token = await this.auth.idToken();
      if (token) {
        const res = await fetch(this.url(), {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ version, colour }),
        });
        const body: unknown = await res.json().catch(() => null);
        if (res.status === 200) { const answer = shape(body); if (answer) out = { kind: 'saved', answer }; }
        else if (pausedRefusal(res.status, body)) out = { kind: 'paused' };
        else if (res.status === 409) { const latest = shape((body as { latest?: unknown } | null)?.latest); if (latest) out = { kind: 'changed', latest }; }
      }
    } catch { /* out stays failed */ }
    // Only a 200 or 409 for the same sign-in counts (M-3); anything late for someone else is dropped.
    if (!sub || mine !== this.signIn || this.auth.user()?.sub !== sub) return { kind: 'dropped' };
    return out;
  }
}
