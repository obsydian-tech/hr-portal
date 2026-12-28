import { ChangeDetectionStrategy, Component } from '@angular/core';
import { PpPageHeader } from '../../ds';

@Component({ selector: 'app-hd-new-document', imports: [PpPageHeader], changeDetection: ChangeDetectionStrategy.OnPush, template: `<div class="pp-stack pp-gap-300"><pp-page-header heading="Add a document" /><p class="pp-text">Coming soon</p></div>` })
export class NewDocumentPage {}
