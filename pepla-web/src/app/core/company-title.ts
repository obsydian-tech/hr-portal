import { EnvironmentInjector, Injectable, effect, inject, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterStateSnapshot, TitleStrategy } from '@angular/router';
import { CompanyName } from './company-name';

const PRODUCT = ' · Naleko People';
/** The signed-in areas (under a signed-in frame or guard). /score, sign-in and the public site are shared pages. */
const SIGNED_IN = /^\/(hr|hire|admin|start|ask-hr|help-desk)(\/|$|\?)/;

/** NH-388 (MT-02): on a signed-in route the tab says "{page} · {company}", or "{page}" until the name is known. */
@Injectable({ providedIn: 'root' })
export class CompanyTitle extends TitleStrategy {
  private readonly title = inject(Title);
  private readonly company = inject(CompanyName);
  private readonly page = signal<string | null>(null);
  private readonly injector = inject(EnvironmentInjector);
  private started = false;

  constructor() {
    super();
    effect(() => {
      const page = this.page();
      const name = this.company.name();
      if (page === null) return;
      this.title.setTitle(name ? `${page} · ${name}` : page);
    });
  }

  override updateTitle(snapshot: RouterStateSnapshot): void {
    const built = this.buildTitle(snapshot);
    if (!SIGNED_IN.test(snapshot.url)) {
      this.page.set(null);
      if (built !== undefined) this.title.setTitle(built);
      return;
    }
    this.page.set((built ?? '').replace(PRODUCT, ''));
    // Pages outside the signed-in frames (the panel member's feedback page) still need the read; loaded lazily so the
    // public site's bundle keeps no sign-in code.
    if (!this.started) {
      this.started = true;
      void import('./company.service').then((m) => this.injector.get(m.CompanyService));
    }
  }

  /** A page that names itself from what it loads (a person, a document, a candidate). */
  setPage(page: string): void {
    this.page.set(page);
  }
}
