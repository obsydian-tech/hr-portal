import { Injectable, computed, signal } from '@angular/core';
import { environment } from '../../environments/environment';

export type Bar = 'old' | 'top';
const KEY = 'naleko-nav';
/** NAV-12 changes this one line. */
const DEFAULT: Bar = 'old';

/** Which bar the frames draw (D-571.3). Only where `newTopBar` is on; kept for this browser tab. */
@Injectable({ providedIn: 'root' })
export class BarChoice {
  readonly offered = environment.newTopBar;
  private readonly picked = signal<Bar>(this.read());
  readonly bar = computed<Bar>(() => (this.offered ? this.picked() : DEFAULT));

  choose(bar: Bar): void {
    if (!this.offered) return;
    this.picked.set(bar);
    try { sessionStorage.setItem(KEY, bar); } catch { /* blocked: lasts until a reload */ }
  }
  /** ?nav=top or ?nav=old in the address a signed-in page was opened with. */
  fromAddress(url: string): void {
    const nav = new URLSearchParams(url.split('#')[0].split('?')[1] ?? '').get('nav');
    if (nav === 'top' || nav === 'old') this.choose(nav);
  }
  private read(): Bar {
    if (!environment.newTopBar) return DEFAULT;
    try { const v = sessionStorage.getItem(KEY); return v === 'top' || v === 'old' ? v : DEFAULT; } catch { return DEFAULT; }
  }
}
