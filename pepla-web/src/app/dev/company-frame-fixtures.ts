import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { BreakpointObserver } from '@angular/cdk/layout';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { PP_ALL } from '../ds/all';
import type { NavSection } from '../ds';

/** NH-387: the company frame, logo box, colour part and paused notice shown on /dev/design-system (no live page uses them yet; MT-02 does). */
const WIDE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="100" viewBox="0 0 600 100"><rect width="600" height="100" fill="#00668D"/><circle cx="50" cy="50" r="40" fill="#ffffff"/></svg>')}`;

@Component({
  selector: 'app-company-frame-fixtures',
  imports: [...PP_ALL],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section data-nh387="logo"><pp-company-logo name="Mokoena Logistics" [src]="wide" /></section>
    <section data-nh387="logo-large"><pp-company-logo name="Mokoena Logistics" [src]="wide" size="large" /></section>
    <section data-nh387="logo-text"><pp-company-logo name="Sunbird Bakery" /></section>
    <section data-nh387="logo-text-long"><pp-company-logo [name]="long" /></section>
    <section data-nh387="logo-link"><pp-company-logo name="Mokoena Logistics" [src]="wide" link="/dev/parity" /></section>
    @for (f of frames; track f.key) {
      <section [attr.data-nh387]="f.key" [attr.data-theme]="f.dark ? 'dark' : 'light'" [style.--_company-header]="f.header" [style.--_company-header-text]="f.text">
        <pp-app-shell [inline]="true" [inlineHeight]="420" [phone]="phone()">
          <pp-side-navigation [inline]="!phone()" [inlineHeight]="420" brand="company" [company]="f.company" [logo]="f.logo" [sections]="nav" />
          <pp-top-navigation [inline]="true" [compact]="phone()" brand="company" [companyColour]="true" [company]="f.company" [logo]="f.logo" home="/hr" userName="Thandi Mokoena" />
          <h1 class="pp-heading">Today</h1>
          <button ppButton appearance="primary" type="button">Add employee</button>
        </pp-app-shell>
      </section>
    }
    <section data-nh387="paused-hr" [style.--_company-header]="frames[0].header" [style.--_company-header-text]="frames[0].text">
      <pp-app-shell [inline]="true" [inlineHeight]="360" [phone]="phone()">
        <pp-side-navigation [inline]="!phone()" [inlineHeight]="360" brand="company" company="Mokoena Logistics" [logo]="wide" [sections]="nav" />
        <pp-top-navigation [inline]="true" [compact]="phone()" brand="company" [companyColour]="true" company="Mokoena Logistics" [logo]="wide" home="/hr" userName="Thandi Mokoena" />
        <pp-banner>Your company is paused. You can look at and export your records. To change anything, contact us.</pp-banner>
        <h1 class="pp-heading">Today</h1>
      </pp-app-shell>
    </section>
    <section data-nh387="paused-employee">
      <pp-inline-message tone="warning">Your company is paused. You can look at and export your records. To change anything, contact us.</pp-inline-message>
      <h2 class="pp-heading">Your documents</h2>
    </section>
    <section data-nh387="colour-part"><pp-brand-preview company="Mokoena Logistics" /></section>
  `,
})
export class CompanyFrameFixtures {
  protected readonly phone = toSignal(inject(BreakpointObserver).observe('(max-width: 767px)').pipe(map((r) => r.matches)), { initialValue: false });
  protected readonly wide = WIDE;
  protected readonly long = 'Sunbird Bakery and Confectionery Wholesale Distributors Ltd.';
  protected readonly nav: NavSection[] = [{ items: [{ label: 'Today', icon: 'house', link: '/hr' }, { label: 'People', icon: 'users', link: '/hr/employees' }] }];
  private static sky = { header: 'var(--color-background-accent-sky-bolder)', text: 'var(--color-text-inverse)' };
  private static amber = { header: 'var(--color-background-accent-amber-subtle)', text: 'var(--color-text)' };
  protected readonly frames = [
    { key: 'frame-sky', company: 'Mokoena Logistics', logo: WIDE as string | undefined, dark: false, ...CompanyFrameFixtures.sky },
    { key: 'frame-amber', company: 'Sunbird Bakery', logo: undefined, dark: false, ...CompanyFrameFixtures.amber },
    { key: 'frame-sky-dark', company: 'Mokoena Logistics', logo: WIDE as string | undefined, dark: true, ...CompanyFrameFixtures.sky },
    { key: 'frame-amber-dark', company: 'Sunbird Bakery', logo: undefined, dark: true, ...CompanyFrameFixtures.amber },
  ];
}
