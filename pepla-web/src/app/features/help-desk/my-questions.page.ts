import { ChangeDetectionStrategy, Component } from '@angular/core';
import { PpPageHeader } from '../../ds';

@Component({ selector: 'app-hd-my-questions', imports: [PpPageHeader], changeDetection: ChangeDetectionStrategy.OnPush, template: `<div class="pp-stack pp-gap-300"><pp-page-header heading="My questions" /><p class="pp-text">Coming soon</p></div>` })
export class MyQuestionsPage {}
