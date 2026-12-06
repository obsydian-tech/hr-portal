import { Injectable } from '@angular/core';
import { PpSiteMotion } from '../../motion';

/**
 * The Security page shows every arrival in place, as the kit's "Security page" does: the kit page hides nothing and starts no arrival transition
 * (SITE-13 AC-11 compares every transition and animation the page starts with the kit's, both ways). The page provides this in place of `PpSiteMotion`:
 * it watches nothing and never sets `data-site-reveal`, so nothing is hidden and nothing fades or rises on scroll. Same as the Compliance page (SITE-11).
 */
@Injectable()
export class PpSecMotion extends PpSiteMotion {
  override observe(): void { /* nothing is hidden, so there is nothing to show */ }
  override unobserve(): void { /* nothing is watched */ }
}
