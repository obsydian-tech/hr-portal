import type { Routes } from '@angular/router';

/** The Recruitment settings pages (REC-UI-06 step A, and Flags from step B). */
export const SETTINGS_ROUTES: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'stages' },
  { path: 'stages', loadComponent: () => import('./pages').then((m) => m.StagesPage), title: 'Stages · Naleko People' },
  { path: 'seniority-levels', loadComponent: () => import('./pages').then((m) => m.SeniorityPage), title: 'Seniority levels · Naleko People' },
  { path: 'interviews-per-level', loadComponent: () => import('./pages').then((m) => m.InterviewsPage), title: 'Interviews per level · Naleko People' },
  { path: 'what-the-panel-scores', loadComponent: () => import('./pages').then((m) => m.ScoringPage), title: 'What the panel scores · Naleko People' },
  { path: 'not-hired', loadComponent: () => import('./pages').then((m) => m.NotHiredPage), title: 'Not hired · Naleko People' },
  { path: 'time-limits', loadComponent: () => import('./pages').then((m) => m.TimeLimitsPage), title: 'Time limits · Naleko People' },
  { path: 'flags', loadComponent: () => import('./flags').then((m) => m.FlagsPage), title: 'Flags · Naleko People' },
  { path: 'mood-scale', loadComponent: () => import('./pages').then((m) => m.MoodPage), title: 'Mood scale · Naleko People' },
];
