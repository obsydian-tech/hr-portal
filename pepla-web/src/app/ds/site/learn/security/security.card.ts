import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, inject } from '@angular/core';
import { PpIcon } from '../../../core/icon';
import { LearnClock } from '../learn.clock';

/**
 * The Security page's hero card: the audit log of John Doe. The four rows are taken out and come back at 0.7s, 2.0s, 3.3s and 4.6s, and the run starts again at
 * 9.1s. It is the kit's card ("Learn more top: Security") and the kit's script (`site-page-heroes.js`, `security`), step for step: it starts when 30% of it is in
 * view, and under `data-site-still` nothing runs and the four rows stay. The card keeps room for four rows (kit `--hero`), so its height never changes.
 * Projected into the page top as `[ppSiteLearnCard]`. Browser only. Spec: SITE-13 AC-4.
 */
@Component({
  selector: 'div[ppSecCard]',
  imports: [PpIcon],
  providers: [LearnClock],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<div class="pp-site-hcard__head"><span class="pp-site-hcard__avatar" aria-hidden="true"><svg ppIcon="shield" /></span><div class="pp-site-hcard__who"><b class="pp-site-hcard__name">Audit log · John Doe</b><span class="pp-site-hcard__sub">Sample data</span></div><span class="pp-site-status pp-site-status--success">Recording</span></div><div class="pp-site-audit"><ol class="pp-site-audit__list pp-site-audit__list--hero" aria-live="polite"><li class="pp-site-audit__row"><time class="pp-site-audit__time">09:12</time><span class="pp-site-who pp-site-who--person"><span class="pp-site-who__kind">Person</span>John Doe</span><span class="pp-site-audit__what">Gave POPIA consent</span></li><li class="pp-site-audit__row"><time class="pp-site-audit__time">09:14</time><span class="pp-site-who pp-site-who--person"><span class="pp-site-who__kind">Person</span>John Doe</span><span class="pp-site-audit__what">Uploaded ID document</span></li><li class="pp-site-audit__row"><time class="pp-site-audit__time">09:15</time><span class="pp-site-who pp-site-who--agent"><span class="pp-site-who__kind">Agent</span>Batsi</span><span class="pp-site-audit__what">Read ID document, suggested Matches</span></li><li class="pp-site-audit__row"><time class="pp-site-audit__time">09:42</time><span class="pp-site-who pp-site-who--person"><span class="pp-site-who__kind">Person</span>Jane Smith</span><span class="pp-site-audit__what">Accepted ID document</span></li></ol></div><div class="pp-site-hcard__note"><span class="pp-site-status pp-site-status--brand">Sample data</span><span>Every entry kept with a name and a time</span></div>
  `,
  host: { class: 'pp-site-hcard', role: 'group', 'aria-label': 'Sample audit log', 'data-demo': 'hcard-security' },
})
export class PpSecCard {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly clock = inject(LearnClock);

  constructor() {
    afterNextRender(() => {
      const card = this.el, clock = this.clock;
      if (clock.still) return;
      const list = card.querySelector<HTMLElement>('.pp-site-audit__list')!;
      const rows = Array.from(list.querySelectorAll<HTMLElement>('.pp-site-audit__row'));
      const play = () => {
        clock.stop();
        rows.forEach((r) => r.remove());
        rows.forEach((r, i) => clock.at(700 + i * 1300, () => list.appendChild(r)));
        clock.at(700 + rows.length * 1300 + 3200, play);
      };
      clock.onView(card, play, 0.3);
    });
  }
}
