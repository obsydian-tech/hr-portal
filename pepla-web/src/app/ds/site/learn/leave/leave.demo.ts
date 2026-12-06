import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, booleanAttribute, computed, inject, input } from '@angular/core';
import { PpIcon } from '../../../core/icon';
import { PpSiteReveal } from '../../motion';
import { LearnClock } from '../learn.clock';
import type { LearnDemoText } from '../learn.types';
import { LEAVE_ENGINES, stillEnd, type LeaveEngine } from './leave.engines';

/**
 * A demo section of the Leave page: the words and the list on one side, the sample panel on the other (projected), as the kit's Leave page draws it.
 * It plays once, the first time it is in view, keeps its place when it scrolls away and back, and Play again restarts it and keeps focus on the button (the
 * certificate register has none: its filters cycle on their own). With `data-site-still` on the page nothing is scheduled and the section shows its last step; the
 * run's own marks are the kit's markup, except for the renewal read's scan and pressed button, set here. Browser only: nothing runs on the server.
 * Same rule as the SITE-08 demo section (`PpSiteLearnDemo`).
 */
@Component({
  selector: 'section[ppLeaveDemo]',
  imports: [PpIcon, PpSiteReveal],
  providers: [LearnClock],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<div class="pp-site-wrap pp-site-demo__split"><div class="pp-site-demo__text"><p class="pp-site-eyebrow" [ppSiteReveal]="0">{{ text().eyebrow }}</p>
<h2 class="pp-site-demo__title" [ppSiteReveal]="1" [id]="titleId()">{{ text().title }}</h2>
<p class="pp-site-demo__lead" [ppSiteReveal]="2">{{ text().lead }}</p>
<ul class="pp-site-demo__list" [ppSiteReveal]="3">@for (p of text().points; track p.text) {<li class="pp-site-demo__item"><span class="pp-site-demo__tick" aria-hidden="true"><svg ppIcon="check" /></span>{{ p.text }}@if (p.batsi) {<span class="pp-lozenge pp-lozenge--agent"><svg ppIcon="sparkles" />Batsi</span>}</li>}</ul>
</div>
<div class="pp-site-demo__vis" [ppSiteReveal]="2"><ng-content /></div>
</div>
  `,
  host: {
    class: 'pp-site-demo',
    '[class.pp-site-demo--cream]': 'cream()',
    '[class.pp-site-demo--flip]': 'flip()',
    '[attr.aria-labelledby]': 'titleId()',
    'data-live': '',
  },
})
export class PpLeaveDemo {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly clock = inject(LearnClock);
  private readonly destroyed = inject(DestroyRef);
  /** Keeps the ids of this section unique where the page holds more than one. */
  readonly uid = input.required<string>();
  readonly text = input.required<LearnDemoText>();
  readonly engine = input.required<LeaveEngine>();
  readonly cream = input(false, { transform: booleanAttribute });
  readonly flip = input(false, { transform: booleanAttribute });
  protected readonly titleId = computed(() => `demo-t-${this.uid()}`);

  constructor() {
    afterNextRender(() => {
      const clock = this.clock;
      if (clock.still) stillEnd(this.engine(), this.el);
      const listeners: Array<() => void> = [];
      LEAVE_ENGINES[this.engine()]({
        sec: this.el,
        clock,
        on: (el, type, fn) => { el.addEventListener(type, fn); listeners.push(() => el.removeEventListener(type, fn)); },
        start: (play, threshold = 0.35) => { if (!clock.still) clock.onView(this.el, play, threshold); },
      });
      this.destroyed.onDestroy(() => listeners.forEach((off) => off()));
    });
  }
}

