import type { Routes } from '@angular/router';
import { accessGuard } from '../../core/auth/auth.guard';
import { ASK_ACCESS, DESK_ADMIN_ACCESS, DESK_HR_ACCESS, ONE_QUESTION_ACCESS, QUESTIONS_ACCESS } from '../../core/help-desk-nav';

const shell = () => import('./help-desk-shell').then((m) => m.HelpDeskShell);
export const ASK_HR_ROUTES: Routes = [{ path: '', canActivate: [accessGuard(ASK_ACCESS)], loadComponent: shell, children: [
  { path: '', loadComponent: () => import('./ask-hr.page').then((m) => m.AskHrPage), title: 'Ask HR · Naleko People' },
  { path: 'answers/:id', loadComponent: () => import('./ask-answer.page').then((m) => m.AskAnswerPage), title: 'Ask HR · Naleko People' },
  { path: 'new', loadComponent: () => import('./ask-new.page').then((m) => m.AskNewPage), title: 'Ask HR a question · Naleko People' },
  { path: 'private', loadComponent: () => import('./ask-private.page').then((m) => m.AskPrivatePage), title: 'Something private · Naleko People' },
  { path: 'questions', loadComponent: () => import('./my-questions.page').then((m) => m.MyQuestionsPage), title: 'My questions · Naleko People' },
  { path: 'questions/:id', loadComponent: () => import('./my-question.page').then((m) => m.MyQuestionPage), title: 'My questions · Naleko People' },
] }];
export const HELP_DESK_ROUTES: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'questions' },
  { path: 'settings', canActivate: [accessGuard(DESK_ADMIN_ACCESS)], loadComponent: () => import('../admin/admin-shell').then((m) => m.AdminShell), children: [
  { path: 'topics', loadComponent: () => import('./topics.page').then((m) => m.TopicsPage), title: 'Topics · Naleko People' },
  { path: 'topics/:id', loadComponent: () => import('./topic.page').then((m) => m.TopicPage), title: 'Topics · Naleko People' },
  { path: 'times', loadComponent: () => import('./times.page').then((m) => m.TimesPage), title: 'Reply times and emails · Naleko People' },
  { path: 'private', loadComponent: () => import('./private.page').then((m) => m.PrivatePage), title: 'Private matters · Naleko People' },
  { path: 'open', loadComponent: () => import('./open.page').then((m) => m.OpenPage), title: 'Open the help desk to staff · Naleko People' },
  ] },
  { path: '', canActivate: [accessGuard(ONE_QUESTION_ACCESS)], loadComponent: shell, children: [
  { path: 'questions', canActivate: [accessGuard(QUESTIONS_ACCESS)], loadComponent: () => import('./questions.page').then((m) => m.QuestionsPage), title: 'Questions · Naleko People' },
  { path: 'questions/:id', canActivate: [accessGuard(ONE_QUESTION_ACCESS)], loadComponent: () => import('./question.page').then((m) => m.QuestionPage), title: 'Questions · Naleko People' },
  { path: 'numbers', canActivate: [accessGuard(DESK_HR_ACCESS)], loadComponent: () => import('./numbers.page').then((m) => m.NumbersPage), title: 'Numbers · Naleko People' },
  { path: 'answers', canActivate: [accessGuard(DESK_HR_ACCESS)], loadComponent: () => import('./answers.page').then((m) => m.AnswersPage), title: 'Company answers · Naleko People' },
  { path: 'answers/new/article', canActivate: [accessGuard(DESK_HR_ACCESS)], loadComponent: () => import('./new-article.page').then((m) => m.NewArticlePage), title: 'Write an article · Naleko People' },
  { path: 'answers/new/link', canActivate: [accessGuard(DESK_HR_ACCESS)], loadComponent: () => import('./new-link.page').then((m) => m.NewLinkPage), title: 'Add a link · Naleko People' },
  { path: 'answers/new/question', canActivate: [accessGuard(DESK_HR_ACCESS)], loadComponent: () => import('./new-question.page').then((m) => m.NewQuestionPage), title: 'Question and answer · Naleko People' },
  { path: 'answers/new/document', canActivate: [accessGuard(DESK_HR_ACCESS)], loadComponent: () => import('./new-document.page').then((m) => m.NewDocumentPage), title: 'Add a document · Naleko People' },
  { path: 'answers/spreadsheet', canActivate: [accessGuard(DESK_HR_ACCESS)], loadComponent: () => import('./spreadsheet.page').then((m) => m.SpreadsheetPage), title: 'Check your questions and answers · Naleko People' },
  { path: 'answers/due', canActivate: [accessGuard(DESK_HR_ACCESS)], loadComponent: () => import('./due.page').then((m) => m.DuePage), title: 'Due for a check · Naleko People' },
  { path: 'answers/:id', canActivate: [accessGuard(DESK_HR_ACCESS)], loadComponent: () => import('./answer.page').then((m) => m.AnswerPage), title: 'Company answers · Naleko People' },
  ] },
];
