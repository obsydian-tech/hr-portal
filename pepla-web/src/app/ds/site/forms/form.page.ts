import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { PpIcon } from '../../index';
import { LEARN_LIGHTS } from '../learn/learn.top';
import { PpSiteLearnLink } from '../learn/learn.link';
import { PpSiteLights } from '../lights';
import { PpSiteReveal } from '../motion';
import { PpSiteShine } from '../shine';
import { PpSiteFormCard } from './form.card';
import { BOOK_A_DEMO, GET_STARTED, type SiteFormKind, type SiteFormState } from './forms.content';

/**
 * The page under the header of Get started and Book a demo: the soft lights, the breadcrumb, the page name, the headline with its shine,
 * the lead, the facts, the form card beside them (under them on a phone) and the three lines of what happens next.
 * Every word is data (`forms.content.ts`). Spec: SITE-15 (NH-220), kit "Site form pages" and "Site form page".
 */
@Component({
  selector: 'section[ppSiteFormPage]',
  imports: [PpIcon, PpSiteLearnLink, PpSiteLights, PpSiteReveal, PpSiteShine, PpSiteFormCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<div ppSiteLights plain [lights]="lights"></div>
<div class="pp-site-wrap pp-site-form-page__grid"><div class="pp-site-form-page__intro">
<nav class="pp-site-crumb" aria-label="Breadcrumb" [ppSiteReveal]="1"><ol class="pp-site-crumb__list"><li class="pp-site-crumb__item"><a href="#" ppSiteLearnLink>Home</a><svg ppIcon="chevron-right" /></li><li class="pp-site-crumb__item"><span aria-current="page">{{ c().crumb }}</span></li></ol></nav>
<p class="pp-site-eyebrow" [ppSiteReveal]="2">{{ c().eyebrow }}</p>
<h1 class="pp-site-form-page__title" [ppSiteReveal]="3" [id]="titleId()">{{ c().title }} <span ppSiteShine inline [text]="c().shine"></span></h1>
<p class="pp-site-form-page__lead" [ppSiteReveal]="4">{{ c().lead }}</p>
<ul class="pp-site-hero__chips pp-site-form-page__facts" aria-label="Good to know" [ppSiteReveal]="5">@for (fact of c().facts; track fact) {<li class="pp-site-hero__chip">{{ fact }}</li>}</ul>
</div>
<div class="pp-site-form-page__card" [ppSiteReveal]="4"><div ppSiteFormCard [content]="c()" [uid]="uid()" [state]="state()"></div></div>
<ol class="pp-site-next pp-site-form-page__next" aria-label="What happens next" [ppSiteReveal]="5">@for (n of c().next; track n.title) {<li class="pp-site-next__item"><span><span class="pp-site-next__title">{{ n.title }}</span>{{ n.text }}</span></li>}</ol>
</div>
  `,
  host: { class: 'pp-site-hero pp-site-form-page', '[attr.aria-labelledby]': 'titleId()', '[id]': 'mainId()' },
})
export class PpSiteFormPage {
  /** Which page: Get started or Book a demo. */
  readonly kind = input.required<SiteFormKind>();
  /** Makes the ids of this page unique where more than one is shown. */
  readonly uid = input.required<string>();
  readonly state = input<SiteFormState>('empty');
  /** The id of this page's `main` target, which the header's "Skip to content" moves to. */
  readonly mainId = computed(() => `main-${this.uid()}`);
  protected readonly c = computed(() => (this.kind() === 'get-started' ? GET_STARTED : BOOK_A_DEMO));
  protected readonly titleId = computed(() => `fp-title-${this.uid()}`);
  protected readonly lights = LEARN_LIGHTS;
}
