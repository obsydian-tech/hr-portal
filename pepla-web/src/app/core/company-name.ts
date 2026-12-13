import { Injectable, signal } from '@angular/core';

/**
 * NH-388 (MT-02): the signed-in company's name, as the signed-in frames read it (CompanyService, loaded with them).
 * Kept apart from CompanyService so the tab title strategy (eager) does not pull sign-in code into the public site.
 */
@Injectable({ providedIn: 'root' })
export class CompanyName {
  readonly name = signal('');
  readonly paused = signal(false);
}
