import { ChangeDetectionStrategy, Component } from '@angular/core';
import { PpIcon } from '../../../core/icon';

// The panels of the Security page's five demos (SITE-13). Each is the kit's panel, word for word, as the kit draws it when the demo has finished ("Security page",
// `scripts/preview/site-security.js`): a page with no script, a print and `data-site-still` show exactly this. What moves in it is `security.engines.ts`, started
// by the demo section that holds it.

/** Approval queue. Kit: Site approval queue, Site who did it. */
@Component({
  selector: 'div[ppSecQueue]',
  imports: [PpIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<div class="pp-site-demo__top"><span class="pp-site-demo__top-title">Approval queue</span><span class="pp-site-demo__top-note">Sample data</span></div><div class="pp-site-demo__body"><div class="pp-site-queue"><div class="pp-site-queue__item pp-site-queue__item--agent pp-site-step pp-site-step--in"><div class="pp-site-queue__row"><span class="pp-site-who pp-site-who--agent"><span class="pp-site-who__kind">Agent</span>Batsi</span><span class="pp-site-state" role="status"><span class="pp-site-status pp-site-status--warning pp-site-state__item" data-state="wait" aria-hidden="true">Waiting for approval</span><span class="pp-site-status pp-site-status--success pp-site-state__item pp-site-state__item--on" data-state="done">Approved</span></span></div><span class="pp-site-queue__name">Reminder to Candidate 3</span><span class="pp-site-queue__note">Bank letter and matric missing. Drafted 09:43.</span></div><div class="pp-site-queue__item pp-site-step pp-site-step--in"><div class="pp-site-queue__row"><span class="pp-site-queue__name">HR system sync</span><span class="pp-site-status">API key</span></div><span class="pp-site-queue__note">Check documents · John Doe · 10:12</span></div></div><div class="pp-site-approval"><div class="pp-site-approval__decide pp-site-approval__decide--done pp-site-step pp-site-step--in"><button class="pp-button pp-button--primary pp-button--small" type="button">Approve</button><button class="pp-button pp-button--default pp-button--small" type="button" tabindex="-1">Reject</button><span class="pp-site-approval__accepted"><span class="pp-site-ok pp-site-ok--in" aria-hidden="true"><svg ppIcon="check" /></span>Approved by Jane Smith, 09:44. Reminder sent.</span></div><span class="pp-site-approval__log pp-site-step pp-site-step--in"><svg ppIcon="file-text" />Logged: reminder approved by Jane Smith</span></div></div><button class="pp-site-demo__again pp-site-demo__again--in" type="button">Play again</button>
  `,
  host: { 'class': 'pp-site-demo__panel', 'role': 'group', 'aria-label': 'Sample: approval queue' },
})
export class PpSecQueue {}

/** The audit log of one employee, with its export. Kit: Site audit log. */
@Component({
  selector: 'div[ppSecAudit]',
  imports: [PpIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<div class="pp-site-demo__top"><span class="pp-site-demo__top-title">Audit log · John Doe</span><span class="pp-site-demo__top-note">Sample data</span></div><div class="pp-site-demo__body"><div class="pp-site-audit"><ol class="pp-site-audit__list pp-site-audit__list--tall" aria-live="polite"><li class="pp-site-audit__row"><time class="pp-site-audit__time">09:00</time><span class="pp-site-who pp-site-who--agent"><span class="pp-site-who__kind">Agent</span>Batsi</span><span class="pp-site-audit__what">Asked John Doe for his UIF reference number</span></li><li class="pp-site-audit__row"><time class="pp-site-audit__time">09:12</time><span class="pp-site-who pp-site-who--person"><span class="pp-site-who__kind">Person</span>John Doe</span><span class="pp-site-audit__what">Gave POPIA consent</span></li><li class="pp-site-audit__row"><time class="pp-site-audit__time">09:14</time><span class="pp-site-who pp-site-who--person"><span class="pp-site-who__kind">Person</span>John Doe</span><span class="pp-site-audit__what">Uploaded ID document</span></li><li class="pp-site-audit__row"><time class="pp-site-audit__time">09:15</time><span class="pp-site-who pp-site-who--agent"><span class="pp-site-who__kind">Agent</span>Batsi</span><span class="pp-site-audit__what">Read ID document, suggested Matches</span></li><li class="pp-site-audit__row"><time class="pp-site-audit__time">09:42</time><span class="pp-site-who pp-site-who--person"><span class="pp-site-who__kind">Person</span>Jane Smith</span><span class="pp-site-audit__what">Accepted ID document</span></li><li class="pp-site-audit__row"><time class="pp-site-audit__time">09:45</time><span class="pp-site-who pp-site-who--person"><span class="pp-site-who__kind">Person</span>Jane Smith</span><span class="pp-site-audit__what">Viewed John Doe’s ID number</span></li></ol><div class="pp-site-audit__foot"><span>Every entry kept with a name and a time</span><span class="pp-site-audit__export"><svg ppIcon="download" />Export to CSV</span></div></div></div><button class="pp-site-demo__again pp-site-demo__again--in" type="button">Play again</button>
  `,
  host: { 'class': 'pp-site-demo__panel', 'role': 'group', 'aria-label': 'Sample: audit log' },
})
export class PpSecAudit {}

/** Personal data hidden by default, with Show. Kit: Site hidden personal data. */
@Component({
  selector: 'div[ppSecHidden]',
  imports: [PpIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<div class="pp-site-demo__top"><span class="pp-site-demo__top-title">John Doe · Personal data</span><span class="pp-site-demo__top-note">Sample data</span></div><div class="pp-site-demo__body"><div class="pp-site-hidden"><div class="pp-site-hidden__row"><span class="pp-site-hidden__label">ID number</span><span class="pp-site-hidden__value"><span class="pp-site-hidden__copy">•••••• ••• 0861</span><span class="pp-site-hidden__copy pp-site-hidden__copy--shown" aria-hidden="true">900101 500 0861</span></span><button class="pp-button pp-button--default pp-button--small" type="button">Show</button></div><div class="pp-site-hidden__row"><span class="pp-site-hidden__label">Bank account</span><span class="pp-site-hidden__value"><span class="pp-site-hidden__copy">•••• 4417</span></span></div><div class="pp-site-hidden__row"><span class="pp-site-hidden__label">Salary</span><span class="pp-site-hidden__value"><span class="pp-site-hidden__copy">R •• •••</span></span></div><p class="pp-site-hidden__note" aria-live="polite">Hidden again. Each Show is logged. Values hide again after 2 minutes.</p><span class="pp-site-hidden__log pp-site-step pp-site-step--in"><svg ppIcon="file-text" />Logged: Jane Smith viewed John Doe’s ID number, 09:45</span></div></div><button class="pp-site-demo__again pp-site-demo__again--in" type="button">Play again</button>
  `,
  host: { 'class': 'pp-site-demo__panel', 'role': 'group', 'aria-label': 'Sample: hidden personal data' },
})
export class PpSecHidden {}

/** POPIA consent, then the upload. Kit: Site POPIA consent. */
@Component({
  selector: 'div[ppSecConsent]',
  imports: [PpIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<div class="pp-site-demo__top"><span class="pp-site-demo__top-title">John Doe · Onboarding</span><span class="pp-site-demo__top-note">Sample data</span></div><div class="pp-site-demo__body"><div class="pp-site-consent pp-site-consent--agreed"><div class="pp-site-consent__notice"><h3 class="pp-site-consent__title">Privacy notice</h3><p class="pp-site-consent__text">Naleko People collects identity and qualification documents for employment checks. The notice states how they are read and who can see them.</p><div class="pp-site-consent__agree"><span class="pp-site-consent__box" aria-hidden="true"><svg ppIcon="check" /></span><span>John Doe agrees to the privacy notice</span></div></div><div class="pp-site-consent__upload"><svg ppIcon="upload" /><span class="pp-site-state pp-site-state--start"><span class="pp-site-state__item" data-state="locked" aria-hidden="true">Upload ID document</span><span class="pp-site-state__item pp-site-state__item--on" data-state="done">ID document uploaded</span></span><span class="pp-site-state" role="status"><span class="pp-site-status pp-site-state__item" data-state="locked" aria-hidden="true">Locked</span><span class="pp-site-status pp-site-status--brand pp-site-state__item" data-state="ready" aria-hidden="true">Ready</span><span class="pp-site-status pp-site-status--success pp-site-state__item pp-site-state__item--on" data-state="done">Uploaded</span></span></div><span class="pp-site-consent__log pp-site-step pp-site-step--in"><svg ppIcon="file-text" />Logged: John Doe gave POPIA consent, 09:12</span></div></div><button class="pp-site-demo__again pp-site-demo__again--in" type="button">Play again</button>
  `,
  host: { 'class': 'pp-site-demo__panel', 'role': 'group', 'aria-label': 'Sample: POPIA consent' },
})
export class PpSecConsent {}

/** Where the data is kept. Kit: Site data residency. */
@Component({
  selector: 'div[ppSecResidency]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<div class="pp-site-demo__top"><span class="pp-site-demo__top-title">Where the data is kept</span><span class="pp-site-demo__top-note">Sample data</span></div><div class="pp-site-demo__body"><div class="pp-site-residency"><div class="pp-site-residency__pin"><span class="pp-site-residency__dot" aria-hidden="true"></span>South Africa</div><div class="pp-site-residency__list"><div class="pp-site-residency__row pp-site-step pp-site-step--in"><span>Employee records</span><span class="pp-site-status pp-site-status--success">South Africa</span></div><div class="pp-site-residency__row pp-site-step pp-site-step--in"><span>Documents</span><span class="pp-site-status pp-site-status--success">South Africa</span></div><div class="pp-site-residency__row pp-site-step pp-site-step--in"><span>Audit history</span><span class="pp-site-status pp-site-status--success">South Africa</span></div></div></div></div><button class="pp-site-demo__again pp-site-demo__again--in" type="button">Play again</button>
  `,
  host: { 'class': 'pp-site-demo__panel', 'role': 'group', 'aria-label': 'Sample: where the data is kept' },
})
export class PpSecResidency {}
