import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, ViewEncapsulation, afterNextRender, inject, signal } from '@angular/core';
import { PpIcon } from '../../../core/icon';
import { PpSiteBand } from '../../band';
import { PpSiteFooter } from '../../footer';
import { PpSiteHeader } from '../../header';
import { PpSitePage } from '../../page';
import { BAND_LIGHTS, BAND_LIGHTS_PHONE } from '../../sections/closing';
import { PpSiteLandPilot } from '../../sections/pilot';
import { PLATFORM_ENDING, PLATFORM_TOP } from '../content';
import { PLATFORM_DEMOS, PLATFORM_TABS } from './platform.content';
import { PpSiteLearnPage } from '../learn.page';
import { PpSiteMotion } from '../../motion';
import { PpPlatMotion } from './platform.motion';
import { PpPlatCard } from './platform.card';
import { PpPlatDemo } from './platform.demo';
import { PpPlatHolidays, PpPlatModules, PpPlatRoles, PpPlatTemplates } from './platform.panels';
import { GET_STARTED } from '../../content';

/** the Platform Learn more page, `/platform`, built the way the Security page is, from the kit's Platform page. */
@Component({
  selector: 'app-platform-page',
  imports: [PpIcon, PpSitePage, PpSiteHeader, PpSiteFooter, PpSiteBand, PpSiteLandPilot, PpSiteLearnPage, PpPlatCard, PpPlatDemo,
    PpPlatModules, PpPlatTemplates, PpPlatHolidays, PpPlatRoles],
  providers: [{ provide: PpSiteMotion, useClass: PpPlatMotion }],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The kit's page has no body margin. The style is added while the page is on screen and goes with it, so signed-in pages keep theirs.
  encapsulation: ViewEncapsulation.None,
  styles: 'body { margin: 0; }',
  template: `
    <div ppSitePilot></div>
    <div ppSitePage>
      <header ppSiteHeader></header>
      <div ppSiteLearnPage uid="platform" [top]="top" [tabs]="tabs" [ending]="ending">
        <div ppSiteLearnCard ppPlatCard></div>
        <section ppPlatDemo id="modules" uid="d1" [text]="demos.mod" engine="mod"><div ppPlatModules></div></section>
        <section ppPlatDemo id="templates" uid="d2" [text]="demos.tpl" engine="tpl" cream flip><div ppPlatTemplates></div></section>
        <section ppPlatDemo id="holidays" uid="d3" [text]="demos.hol" engine="hol"><div ppPlatHolidays></div></section>
        <section ppPlatDemo id="roles" uid="d4" [text]="demos.roles" engine="roles" cream flip><div ppPlatRoles></div></section>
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
export class PlatformPage {
  protected readonly start = GET_STARTED;
  private readonly doc = inject(DOCUMENT);
  protected readonly top = PLATFORM_TOP;
  protected readonly tabs = PLATFORM_TABS;
  protected readonly ending = PLATFORM_ENDING;
  protected readonly demos = PLATFORM_DEMOS;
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
