import { ChangeDetectionStrategy, Component } from '@angular/core';
import { PpPageHeader } from '../../ds';

@Component({ selector: 'app-hd-spreadsheet', imports: [PpPageHeader], changeDetection: ChangeDetectionStrategy.OnPush, template: `<div class="pp-stack pp-gap-300"><pp-page-header heading="Check your questions and answers" /><p class="pp-text">Coming soon</p></div>` })
export class SpreadsheetPage {}
