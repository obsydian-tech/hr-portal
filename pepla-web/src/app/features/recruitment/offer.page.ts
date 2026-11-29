import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { OfferView } from './offer-view';

/** REC-UI-04: one offer, or a new draft for `?candidate=`. The body is OfferView (REC-UI-02 step 7 shares it with the record's Offer tab). */
@Component({
  selector: 'app-offer-page',
  imports: [OfferView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<app-offer-view [offerId]="id" [candidateId]="candidate" />`,
})
export class OfferPage {
  private readonly route = inject(ActivatedRoute);
  protected readonly id = this.route.snapshot.paramMap.get('offerId');
  protected readonly candidate = this.route.snapshot.queryParamMap.get('candidate') ?? '';
}
