import { Injectable } from '@angular/core';

/** NH-397: "Hide this list", kept in the browser per person (core, not features/admin: CHAT-03 AC-15). */
@Injectable({ providedIn: 'root' })
export class SetUpHidden {
  private key(sub: string): string { return `nh397-setup-hidden:${sub}`; }
  isHidden(sub: string): boolean { return localStorage.getItem(this.key(sub)) === '1'; }
  hide(sub: string): void { localStorage.setItem(this.key(sub), '1'); }
}
