import { ChangeDetectionStrategy, Component } from '@angular/core';
import { PpSiteHeader } from '../header';
import { PpSiteStage } from '../frame';
import { PpSiteFormPage } from './form.page';
import type { SiteFormKind, SiteFormState } from './forms.content';
import { SITE_FORM_SENDER, StandInSiteFormSender } from './site-form-sender';

type Device = 'desktop' | 'phone';
interface Example { name: string; device: Device; kind: SiteFormKind; state: SiteFormState; uid: string }

/** The kit's examples, in its order: the desktop ones, then the phone ones, each with the kit's number (`f1` ...) as its ids' ending. */
const EXAMPLES: readonly Example[] = [
  { name: 'Get started, empty', device: 'desktop', kind: 'get-started', state: 'empty', uid: 'f1' },
  { name: 'Get started, with errors', device: 'desktop', kind: 'get-started', state: 'errors', uid: 'f2' },
  { name: 'Get started, filled in', device: 'desktop', kind: 'get-started', state: 'filled', uid: 'f3' },
  { name: 'Get started, sent', device: 'desktop', kind: 'get-started', state: 'sent', uid: 'f4' },
  { name: 'Book a demo, empty', device: 'desktop', kind: 'book-a-demo', state: 'empty', uid: 'f5' },
  { name: 'Book a demo, sent', device: 'desktop', kind: 'book-a-demo', state: 'sent', uid: 'f6' },
  { name: 'Get started, empty', device: 'phone', kind: 'get-started', state: 'empty', uid: 'f7' },
  { name: 'Get started, with errors', device: 'phone', kind: 'get-started', state: 'errors', uid: 'f8' },
  { name: 'Get started, sent', device: 'phone', kind: 'get-started', state: 'sent', uid: 'f9' },
  { name: 'Book a demo, empty', device: 'phone', kind: 'book-a-demo', state: 'empty', uid: 'f10' },
  { name: 'Book a demo, sent', device: 'phone', kind: 'book-a-demo', state: 'sent', uid: 'f11' },
];

const kebab = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * /dev/site-forms: the Get started and Book a demo pages as the kit "Site form pages" shows them, at desktop and phone width, so the tests,
 * the parity check and a reviewer can compare them with the kit. Dev only: not linked, not prerendered, and no public address
 * (`/get-started`, `/book-a-demo`) yet, because nothing is sent anywhere. Send here goes to a stand-in that sends nothing.
 * Each is a `section[data-example]` with an `h2` and one `[data-example-body]` that holds exactly what the kit example holds.
 * Spec: SITE-15 (NH-220), cards/site-15.md.
 */
@Component({
  selector: 'app-site-forms-gallery',
  imports: [PpSiteStage, PpSiteHeader, PpSiteFormPage],
  providers: [{ provide: SITE_FORM_SENDER, useClass: StandInSiteFormSender }],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="pp-stack pp-gap-600" aria-label="Site form pages">
      @for (e of examples; track e.uid) {
        <section class="pp-stack pp-gap-200" [id]="e.id" [attr.data-example]="e.screen"><h2 class="pp-text-heading-small">{{ e.screen }}</h2>
          <div data-example-body><div ppSiteStage [device]="e.device"><header ppSiteHeader [mainId]="'main-' + e.uid"></header><section ppSiteFormPage [kind]="e.kind" [uid]="e.uid" [state]="e.state"></section></div></div></section>
      }
    </main>
  `,
})
export class SiteFormsGalleryPage {
  protected readonly examples = EXAMPLES.map((e) => ({ ...e, screen: `${e.name} (${e.device})`, id: `form-${kebab(e.name)}-${e.device}` }));
}
