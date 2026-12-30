import { ChangeDetectionStrategy, Component } from '@angular/core';
import { AnswerForm } from './answer-form';

@Component({ selector: 'app-hd-new-document', imports: [AnswerForm], changeDetection: ChangeDetectionStrategy.OnPush, template: `<app-hd-answer-form startKind="document" />` })
export class NewDocumentPage {}
