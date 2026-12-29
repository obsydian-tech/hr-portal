import { ChangeDetectionStrategy, Component } from '@angular/core';
import { AnswerForm } from './answer-form';

@Component({ selector: 'app-hd-new-article', imports: [AnswerForm], changeDetection: ChangeDetectionStrategy.OnPush, template: `<app-hd-answer-form startKind="article" />` })
export class NewArticlePage {}
