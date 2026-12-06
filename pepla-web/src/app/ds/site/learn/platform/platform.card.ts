import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, inject } from '@angular/core';
import { PpIcon } from '../../../core/icon';
import { LearnClock } from '../learn.clock';

// the kit's "Learn more top: Platform" card and the platform entry of `site-page-heroes.js`.
// Under data-site-still the card stays on its first step (spec decision 6): it schedules nothing.
@Component({
  selector: 'div[ppPlatCard]',
  imports: [PpIcon],
  providers: [LearnClock],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div class="pp-site-hcard__head"><span class="pp-site-hcard__avatar" aria-hidden="true"><svg ppIcon="layout-grid" /></span><div class="pp-site-hcard__who"><b class="pp-site-hcard__name">Settings · Modules</b><span class="pp-site-hcard__sub">Sample company</span></div><span class="pp-site-status pp-site-status--brand">1 module on</span></div><div class="pp-site-modules"><div class="pp-site-modules__row pp-site-modules__row--included"><div class="pp-toggle pp-toggle--end"><input class="pp-toggle__input" type="checkbox" role="switch" id="phplad-m0" checked disabled aria-describedby="phplad-m0-d"><label class="pp-toggle__label" for="phplad-m0">Employee Records<span class="pp-toggle__description" id="phplad-m0-d">Included with every company</span></label></div></div><div class="pp-site-modules__row" data-m="1"><div class="pp-toggle pp-toggle--end"><input class="pp-toggle__input" type="checkbox" role="switch" id="phplad-m1" tabindex="-1"><label class="pp-toggle__label" for="phplad-m1">Recruitment<span class="pp-toggle__description"><span class="pp-site-state pp-site-state--start"><span class="pp-site-state__item pp-site-state__item--on" data-state="off">Off</span><span class="pp-site-state__item pp-site-modules__on" data-state="on" aria-hidden="true">On</span></span></span></label></div></div><div class="pp-site-modules__row" data-m="2"><div class="pp-toggle pp-toggle--end"><input class="pp-toggle__input" type="checkbox" role="switch" id="phplad-m2" tabindex="-1"><label class="pp-toggle__label" for="phplad-m2">Onboarding and Offboarding<span class="pp-toggle__description"><span class="pp-site-state pp-site-state--start"><span class="pp-site-state__item pp-site-state__item--on" data-state="off">Off</span><span class="pp-site-state__item pp-site-modules__on" data-state="on" aria-hidden="true">On</span></span></span></label></div></div><div class="pp-site-modules__row" data-m="3"><div class="pp-toggle pp-toggle--end"><input class="pp-toggle__input" type="checkbox" role="switch" id="phplad-m3" tabindex="-1"><label class="pp-toggle__label" for="phplad-m3">Leave Management<span class="pp-toggle__description"><span class="pp-site-state pp-site-state--start"><span class="pp-site-state__item pp-site-state__item--on" data-state="off">Off</span><span class="pp-site-state__item pp-site-modules__on" data-state="on" aria-hidden="true">On</span></span></span></label></div></div></div><div class="pp-site-hcard__note" aria-live="polite"><span class="pp-site-status pp-site-status--brand">Sample data</span><span data-note>Switched on by Naleko. Each change logged.</span></div>`,
  host: { 'class': 'pp-site-hcard', 'role': 'group', 'aria-label': 'Sample modules for a company', 'data-demo': 'hcard-platform' },
})
export class PpPlatCard {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly clock = inject(LearnClock);

  constructor() {
    afterNextRender(() => {
      const card = this.el, clock = this.clock;
      if (clock.still) return;
      const rows = Array.from(card.querySelectorAll<HTMLElement>('.pp-site-modules__row[data-m]'));
      const head = card.querySelector<HTMLElement>('.pp-site-hcard__head > .pp-site-status')!;
      const noteEl = card.querySelector<HTMLElement>('[data-note]')!;
      const say = (text: string) => { head.className = 'pp-site-status pp-site-status--brand'; head.textContent = text; };
      const flip = (r: HTMLElement, on: boolean) => {
        r.querySelector<HTMLInputElement>('.pp-toggle__input')!.checked = on;
        r.querySelectorAll<HTMLElement>('.pp-site-state__item').forEach((i) => {
          const me = (i.getAttribute('data-state') === 'on') === on;
          i.classList.toggle('pp-site-state__item--on', me);
          if (me) i.removeAttribute('aria-hidden'); else i.setAttribute('aria-hidden', 'true');
        });
      };
      const play = () => {
        clock.stop(); rows.forEach((r) => flip(r, false)); say('1 module on'); noteEl.textContent = 'Switched on by Naleko. Each change logged.';
        rows.forEach((r, i) => clock.at(1400 + i * 1200, () => { flip(r, true); say(`${i + 2} modules on`); noteEl.textContent = 'Naleko switched on ' + r.querySelector('.pp-toggle__label')!.firstChild!.textContent; }));
        clock.at(1400 + rows.length * 1200 + 3200, play);
      };
      clock.onView(card, play, 0.3);
    });
  }
}
