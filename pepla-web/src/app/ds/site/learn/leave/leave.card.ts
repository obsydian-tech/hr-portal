import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, inject } from '@angular/core';
import { PpIcon } from '../../../core/icon';
import { LearnClock } from '../learn.clock';

/**
 * The Leave page's hero card: John Doe's annual leave is requested, Batsi reminds the line manager, the request is approved and the balance counts 15 to 11 days.
 * The kit's card ("Learn more top: Leave") and the kit's script (`site-page-heroes.js`, `leave`).
 */
@Component({
  selector: 'div[ppLeaveCard]',
  imports: [PpIcon],
  providers: [LearnClock],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<div class="pp-site-hcard__head"><span class="pp-site-hcard__avatar" aria-hidden="true"><svg ppIcon="calendar-days" /></span><div class="pp-site-hcard__who"><b class="pp-site-hcard__name">John Doe · Annual leave</b><span class="pp-site-hcard__sub">14 to 18 Dec 2026</span></div><span class="pp-site-status pp-site-status--brand">Not requested</span></div><div class="pp-site-hcard__box"><div class="pp-site-balance"><div class="pp-site-balance__line"><span>Annual leave balance</span><span class="pp-site-balance__num"><span>15 days</span><span class="pp-site-balance__flash" aria-hidden="true">15 days</span></span><span class="pp-site-balance__bar" aria-hidden="true"><span class="pp-site-balance__fill" style="--_fill: 1"></span></span></div></div><span class="pp-site-hcard__small">4 working days. 16 Dec is a public holiday.</span></div><div class="pp-site-hcard__note" aria-live="polite"><span class="pp-site-status pp-site-status--brand">Sample data</span><span data-note>No request yet</span></div>
  `,
  host: { class: 'pp-site-hcard', role: 'group', 'aria-label': 'Sample leave request', 'data-demo': 'hcard-leave' },
})
export class PpLeaveCard {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly clock = inject(LearnClock);

  constructor() {
    afterNextRender(() => {
      const card = this.el, clock = this.clock;
      const s = card.querySelector<HTMLElement>('.pp-site-hcard__head > .pp-site-status')!, num = card.querySelector<HTMLElement>('.pp-site-balance__num')!, fill = card.querySelector<HTMLElement>('.pp-site-balance__fill')!;
      const noteBox = card.querySelector<HTMLElement>('.pp-site-hcard__note')!, noteText = noteBox.querySelector<HTMLElement>('[data-note]')!;
      const st = (kind: string, text: string) => { s.className = `pp-site-status pp-site-status--${kind}`; s.textContent = text; };
      const note = (text: string) => { noteText.textContent = text; noteBox.classList.remove('pp-site-hcard__note--good'); noteBox.classList.remove('pp-site-hcard__note--late'); };
      const setBal = (v: number) => { num.querySelectorAll('span').forEach((e) => (e.textContent = `${v} days`)); fill.style.setProperty('--_fill', (v / 15).toFixed(4)); };
      const last = () => { st('success', 'Approved'); note('Approved by the line manager'); num.classList.add('pp-site-balance__num--flash'); setBal(11); };
      if (clock.still) { last(); return; }
      const play = () => {
        clock.stop(); st('brand', 'Not requested'); num.classList.remove('pp-site-balance__num--flash'); setBal(15); note('No request yet');
        clock.at(1500, () => { st('brand', 'Waiting for approval'); note('Request sent to the line manager'); });
        clock.at(3800, () => note('Batsi sent the line manager a reminder'));
        clock.at(5800, () => {
          st('success', 'Approved'); note('Approved by the line manager'); num.classList.add('pp-site-balance__num--flash');
          let v = 15;
          const dn = () => { if (v <= 11) return; v--; setBal(v); clock.at(220, dn); };
          dn();
        });
        clock.at(10800, play);
      };
      clock.onView(card, play, 0.3);
    });
  }
}
