import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, ViewEncapsulation, afterNextRender, inject, signal } from '@angular/core';
import { PpIcon } from '../../../core/icon';
import { PpSiteBand } from '../../band';
import { PpSiteFooter } from '../../footer';
import { PpSiteHeader } from '../../header';
import { PpSitePage } from '../../page';
import { BAND_LIGHTS, BAND_LIGHTS_PHONE } from '../../sections/closing';
import { PpSiteLandPilot } from '../../sections/pilot';
import { SECURITY_DEMOS, SECURITY_ENDING, SECURITY_TABS, SECURITY_TOP } from '../content';
import { PpSiteLearnPage } from '../learn.page';
import { PpSiteMotion } from '../../motion';
import { PpSecMotion } from './security.motion';
import { PpSecCard } from './security.card';
import { PpSecDemo } from './security.demo';
import { PpSecAudit, PpSecConsent, PpSecHidden, PpSecQueue, PpSecResidency } from './security.panels';
import { GET_STARTED } from '../../content';

/**
 * The Security and POPIA Learn more page, `/trust` (SITE-13): the pilot bar, the header, the page top with its hero card (the audit log), the sub-menu, the five
 * demos (approvals, the audit trail, hidden data, POPIA consent, data in South Africa), Ask Batsi, the trust strip, "Works together with", the questions, the closing
 * band and the footer, in the kit's order ("Security page", `ui_kits/site-pages.html`). Every word is data in `content/security.ts`; the panels are the kit's markup
 * (`security.panels.ts`) and what moves in them is the kit's script (`security.engines.ts`). Imports nothing from core/auth, so it prerenders and the route loads no
 * signed-in code. Link targets stay as the landing's until SITE-16. Export to CSV downloads nothing (spec decision 7).
 */
@Component({
  selector: 'app-security-page',
  imports: [PpIcon, PpSitePage, PpSiteHeader, PpSiteFooter, PpSiteBand, PpSiteLandPilot, PpSiteLearnPage, PpSecCard, PpSecDemo,
    PpSecQueue, PpSecAudit, PpSecHidden, PpSecConsent, PpSecResidency],
  providers: [{ provide: PpSiteMotion, useClass: PpSecMotion }],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The kit's page has no body margin. The style is added while the page is on screen and goes with it, so signed-in pages keep theirs.
  encapsulation: ViewEncapsulation.None,
  styles: 'body { margin: 0; }',
  template: `
    <div ppSitePilot></div>
    <div ppSitePage>
      <header ppSiteHeader></header>
      <div ppSiteLearnPage uid="security" [top]="top" [tabs]="tabs" [ending]="ending">
        <div ppSiteLearnCard ppSecCard></div>
        <section ppSecDemo id="approvals" uid="d1" [text]="demos.appr" engine="appr"><div ppSecQueue></div></section>
        <section ppSecDemo id="audit" uid="d2" [text]="demos.audit" engine="audit" cream flip><div ppSecAudit></div></section>
        <section ppSecDemo id="hidden-data" uid="d3" [text]="demos.mask" engine="mask"><div ppSecHidden></div></section>
        <section ppSecDemo id="consent" uid="d4" [text]="demos.consent" engine="consent" cream flip><div ppSecConsent></div></section>
        <section ppSecDemo id="residency" uid="d5" [text]="demos.res" engine="res"><div ppSecResidency></div></section>
        <section ppSiteBand ppSiteLearnBand id="demo" reveal [lights]="phone() ? bandPhone : bandDesktop" eyebrow="Book a demo" title="Naleko" accent="People."
          lead="Every employee hired, onboarded and compliant. One app for Recruitment, Onboarding and Offboarding, Leave Management and Compliance Management, with Ask Batsi built in.">
          <a class="pp-site-button pp-site-button--dark pp-site-button--large" href="#demo"><span>Book a demo</span><svg ppIcon="arrow-right" /></a>
          <a class="pp-site-button pp-site-button--line pp-site-button--large" [href]="start">Get started</a>
        </section>
      </div>
      <footer ppSiteFooter></footer>
    </div>
  `,
  host: { '(click)': 'stay($event)' },
})
export class SecurityPage {
  protected readonly start = GET_STARTED;
  private readonly doc = inject(DOCUMENT);
  protected readonly top = SECURITY_TOP;
  protected readonly tabs = SECURITY_TABS;
  protected readonly ending = SECURITY_ENDING;
  protected readonly demos = SECURITY_DEMOS;
  protected readonly bandDesktop = BAND_LIGHTS;
  protected readonly bandPhone = BAND_LIGHTS_PHONE;
  protected readonly phone = signal(false);

  constructor() {
    afterNextRender(() => {
      const q = this.doc.defaultView?.matchMedia?.('(max-width: 767px)');
      if (!q) return;
      this.phone.set(q.matches);
      q.addEventListener('change', (e) => this.phone.set(e.matches));
    });
  }

  /**
   * The site's `<base href="/">` would send a link such as `#demo` to the home page. On this page a link to a place on the page scrolls there, and a `#`
   * link (a page that does not exist yet) stays put. Any other link, and a link whose place is not on this page, behaves as it always did.
   */
  protected stay(e: Event): void {
    if (e.defaultPrevented) return;
    const a = (e.target as Element | null)?.closest?.('a[href^="#"]');
    const href = a?.getAttribute('href');
    if (!a || !href) return;
    if (href === '#') { e.preventDefault(); return; }
    const to = this.doc.getElementById(href.slice(1));
    if (!to) return;
    e.preventDefault();
    to.scrollIntoView({ behavior: this.doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }
}
