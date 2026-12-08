import { DOCUMENT } from '@angular/common';
import { Directive, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { SOON, isInternal } from './content';

/**
 * One rule for every link on the public site (NH-221). `ppSiteGo` takes the target:
 * - a route (`/product/leave`) is a real link that goes through the router, with no page reload, and the new page opens at its top;
 * - a section (`#demo`) or any other address stays a plain link, as before;
 * - no target (`#`, nothing) is a link with no page yet: same element and words, no `href`, `role="link"` and `aria-disabled="true"`.
 *   It is out of the Tab order and a click does nothing.
 */
@Directive({
  selector: 'a[ppSiteGo]',
  host: {
    '[attr.href]': 'live() ? target() : null',
    '[attr.role]': 'live() ? null : "link"',
    '[attr.aria-disabled]': 'live() ? null : "true"',
    '(click)': 'go($event)',
  },
})
export class PpSiteGo {
  readonly target = input<string | null | undefined>(undefined, { alias: 'ppSiteGo' });
  protected readonly live = computed(() => { const t = this.target(); return !!t && t !== SOON; });
  private readonly router = inject(Router);
  private readonly doc = inject(DOCUMENT);

  protected go(e: MouseEvent): void {
    const t = this.target();
    if (!this.live()) { e.preventDefault(); return; }
    if (!t || !isInternal(t) || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    void this.router.navigateByUrl(t).then(() => this.doc.defaultView?.scrollTo(0, 0));
  }
}
