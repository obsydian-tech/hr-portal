import { inject, provideEnvironmentInitializer } from '@angular/core';
import { Routes } from '@angular/router';
import { environment } from '../environments/environment';
import { siteStyles } from './ds/site/site-styles';
import { ModulesService } from './core/modules.service';
import { installTestHook, testRoutes } from './core/test-hook';
import { PpRevealLog } from './ds';
import { ApiRevealLog } from './core/documents/reveal-log.service';
import { MY_TEAM_ACCESS } from './core/nav';
import { accessGuard, adminGuard, employeeGuard, hrGuard, signedOutGuard } from './core/auth/auth.guard';
import { HIRE_ACCESS, MANAGER_ACCESS, OFFERS_ACCESS, SETTINGS_ACCESS, registerRecruitmentNav } from './core/recruitment-nav';
import { registerHelpDeskNav } from './core/help-desk-nav';
import { documentTitle, knownDocumentGuard } from './features/start/document-types';

/**
 * The signed-in app and the sign-in pages. Since SITE-01 these load lazily under site.routes.ts, after `/`
 * (the public page) and before the not-found page, so `/` carries none of this code.
 */
const appRoutes: Routes = [
  ...testRoutes(),
  { path: 'sign-in', canActivate: [signedOutGuard], loadComponent: () => import('./features/sign-in/sign-in.page').then((m) => m.SignInPage), title: 'Sign in · Naleko People' },
  { path: 'forgot-password', canActivate: [signedOutGuard], loadComponent: () => import('./features/forgot-password/forgot-password.page').then((m) => m.ForgotPasswordPage), title: 'Reset your password · Naleko People' },
  { path: 'get-started', canMatch: [() => environment.selfSignUp], canActivate: [signedOutGuard], loadComponent: () => import('./features/sign-up/sign-up.page').then((m) => m.SignUpPage), title: 'Create your company account · Naleko People' },
  { path: 'set-password', loadComponent: () => import('./features/set-password/set-password.page').then((m) => m.SetPasswordPage), title: 'Set your password · Naleko People' },
  { path: 'score', loadComponent: () => import('./features/score/score.page').then((m) => m.ScorePage), title: 'Interview feedback · Naleko People' },
  { path: 'score/:old', loadComponent: () => import('./features/score/score.page').then((m) => m.ScorePage), title: 'Interview feedback · Naleko People' },
  {
    path: 'start',
    canActivate: [employeeGuard],
    loadComponent: () => import('./features/start/employee-shell').then((m) => m.EmployeeShell),
    children: [
      { path: '', loadComponent: () => import('./features/start/start.page').then((m) => m.StartPage), title: 'Welcome · Naleko People' },
      { path: 'onboarding', loadComponent: () => import('./features/start/onboarding.page').then((m) => m.OnboardingPage), title: 'My onboarding · Naleko People' },
      { path: 'privacy-notice', loadComponent: () => import('./features/start/privacy-notice.page').then((m) => m.PrivacyNoticePage), title: 'Privacy notice · Naleko People' },
      { path: 'documents/:type', canActivate: [knownDocumentGuard], loadComponent: () => import('./features/start/document-upload.page').then((m) => m.DocumentUploadPage), title: documentTitle },
    ],
  },
  {
    path: 'me',
    canActivate: [employeeGuard],
    loadComponent: () => import('./features/start/employee-shell').then((m) => m.EmployeeShell),
    children: [
      { path: '', loadComponent: () => import('./features/me/my-details.page').then((m) => m.MyDetailsPage), title: 'My details · Naleko People' },
      { path: 'bank', loadComponent: () => import('./features/me/bank-change.page').then((m) => m.BankChangePage), title: 'Change bank account · Naleko People' },
      { path: 'requests/new', loadComponent: () => import('./features/me/request-change.page').then((m) => m.RequestChangePage), title: 'Request a change · Naleko People' },
      { path: 'requests/:id', loadComponent: () => import('./features/me/my-request.page').then((m) => m.MyRequestPage), title: 'Request · Naleko People' },
    ],
  },
  {
    path: 'hr',
    canActivate: [hrGuard],
    providers: [{ provide: PpRevealLog, useClass: ApiRevealLog }],
    loadComponent: () => import('./features/hr/hr-shell').then((m) => m.HrShell),
    children: [
      { path: '', loadComponent: () => import('./features/hr/hr-home.page').then((m) => m.HrHomePage), title: 'Today · Naleko People' },
      { path: 'ask-batsi', loadComponent: () => import('./features/hr-assistant/assistant-page').then((m) => m.AssistantPage), title: 'Ask Batsi · Naleko People' },
      { path: 'people', loadComponent: () => import('./features/hr/people.page').then((m) => m.PeoplePage), title: 'People · Naleko People' },
      { path: 'people/upload', loadComponent: () => import('./features/hr/people-upload.page').then((m) => m.PeopleUploadPage), title: 'Upload staff · Naleko People' },
      { path: 'people/:id', loadComponent: () => import('./features/hr/person-record.page').then((m) => m.PersonRecordPage), title: 'Record · Naleko People' },
      { path: 'people/:id/requests/:requestId', loadComponent: () => import('./features/hr/requests/request.page').then((m) => m.HrRequestPage), title: 'Request · Naleko People' },
      { path: 'documents', loadComponent: () => import('./features/hr/documents.page').then((m) => m.DocumentsToCheckPage), title: 'Documents to check · Naleko People' },
      { path: 'documents/:id', loadComponent: () => import('./features/hr/document.page').then((m) => m.DocumentPage), title: 'Document · Naleko People' },
      { path: 'employees/new', loadComponent: () => import('./features/hr/register-employee.page').then((m) => m.RegisterEmployeePage), title: 'Register a new employee · Naleko People' },
      { path: 'employees/:id', loadComponent: () => import('./features/hr/employee-detail.page').then((m) => m.EmployeeDetailPage), title: 'Employee · Naleko People' },
    ],
  },
  { path: 'hire/feedback/:interviewId', canActivate: [accessGuard({ module: 'recruitment' })], loadComponent: () => import('./features/recruitment/feedback.page').then((m) => m.FeedbackPage), title: 'Interview feedback · Naleko People' },
  {
    path: 'hire/mine',
    canActivate: [accessGuard(MANAGER_ACCESS)],
    loadComponent: () => import('./features/recruitment/manager-shell').then((m) => m.ManagerShell),
    children: [
      { path: '', loadComponent: () => import('./features/recruitment/mine.page').then((m) => m.MinePage), title: 'My hiring dashboard · Naleko People' },
      { path: 'candidates/:id', loadComponent: () => import('./features/recruitment/candidate-record.page').then((m) => m.CandidateRecordPage), title: 'Candidate · Naleko People' },
      { path: 'why/:tileId', data: { manager: true }, loadComponent: () => import('./features/recruitment/why').then((m) => m.WhyPage), title: 'Why Batsi flagged this · Naleko People' },
    ],
  },
  // NH-380: a manager's own direct team. No module: Records is in every company. HR has People instead.
  {
    path: 'team',
    canActivate: [accessGuard(MY_TEAM_ACCESS)],
    loadComponent: () => import('./features/recruitment/manager-shell').then((m) => m.ManagerShell),
    children: [{ path: '', loadComponent: () => import('./features/team/my-team.page').then((m) => m.MyTeamPage), title: 'My team · Naleko People' }],
  },
  // the seven Recruitment settings pages, in the Admin frame.
  {
    path: 'hire/settings',
    canActivate: [accessGuard(SETTINGS_ACCESS)],
    loadComponent: () => import('./features/admin/admin-shell').then((m) => m.AdminShell),
    loadChildren: () => import('./features/recruitment/settings/settings.routes').then((m) => m.SETTINGS_ROUTES),
  },
  {
    path: 'hire',
    canActivate: [accessGuard(OFFERS_ACCESS)],
    providers: [{ provide: PpRevealLog, useClass: ApiRevealLog }],
    loadComponent: () => import('./features/hr/hr-shell').then((m) => m.HrShell),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'roles' },
      { path: 'offers', canActivate: [accessGuard(OFFERS_ACCESS)], loadComponent: () => import('./features/recruitment/offers.page').then((m) => m.OffersPage), title: 'Offers · Naleko People' },
      { path: 'offers/new', canActivate: [accessGuard(HIRE_ACCESS)], loadComponent: () => import('./features/recruitment/offer.page').then((m) => m.OfferPage), title: 'Offer · Naleko People' },
      { path: 'offers/:offerId', canActivate: [accessGuard(OFFERS_ACCESS)], loadComponent: () => import('./features/recruitment/offer.page').then((m) => m.OfferPage), title: 'Offer · Naleko People' },
      { path: '', canActivate: [accessGuard(HIRE_ACCESS)], children: [
      { path: 'roles', loadComponent: () => import('./features/recruitment/roles.page').then((m) => m.RolesPage), title: 'Roles · Naleko People' },
      { path: 'roles/new', loadComponent: () => import('./features/recruitment/open-role.page').then((m) => m.OpenRolePage), title: 'Open a role · Naleko People' },
      { path: 'pipeline', loadComponent: () => import('./features/recruitment/pipeline.page').then((m) => m.PipelinePage), title: 'Pipeline · Naleko People' },
      { path: 'candidates', loadComponent: () => import('./features/recruitment/candidates.page').then((m) => m.CandidatesPage), title: 'Candidates · Naleko People' },
      { path: 'candidates/old-system', loadComponent: () => import('./features/recruitment/old-system.page').then((m) => m.OldSystemPage), title: 'Not hired by the old system · Naleko People' },
      { path: 'candidates/:id', loadComponent: () => import('./features/recruitment/candidate-record.page').then((m) => m.CandidateRecordPage), title: 'Candidate · Naleko People' },
      { path: 'waiting', loadComponent: () => import('./features/recruitment/waiting.page').then((m) => m.WaitingPage), title: 'Waiting for you · Naleko People' },
      { path: 'why/:tileId', loadComponent: () => import('./features/recruitment/why').then((m) => m.WhyPage), title: 'Why Batsi flagged this · Naleko People' },
      ] },
    ],
  },
  {
    path: 'admin',
    canActivate: [adminGuard],
    loadComponent: () => import('./features/admin/admin-shell').then((m) => m.AdminShell),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'ask-batsi' },
      { path: 'company', loadComponent: () => import('./features/admin/company-details.page').then((m) => m.CompanyDetailsPage), title: 'Company · Naleko People' },
      { path: 'logo-and-colour', loadComponent: () => import('./features/admin/logo-and-colour.page').then((m) => m.LogoAndColourPage), title: 'Logo and colour · Naleko People' },
      { path: 'ask-batsi', loadComponent: () => import('./features/admin/company-switch.page').then((m) => m.CompanySwitchPage), title: 'Ask Batsi · Naleko People' },
      { path: 'users', canActivate: [accessGuard({ roles: ['admin'], unlessPaused: true })], loadComponent: () => import('./features/admin/users.page').then((m) => m.UsersPage), title: 'Users and roles · Naleko People' },
      { path: 'set-up', loadComponent: () => import('./features/admin/set-up.page').then((m) => m.SetUpPage), title: 'Set-up · Naleko People' },
      { path: 'requests', loadComponent: () => import('./features/admin/requests.page').then((m) => m.AdminRequestsPage), title: 'Change requests · Naleko People' },
      { path: 'requests/:id/:requestId', data: { frame: 'admin' }, loadComponent: () => import('./features/hr/requests/request.page').then((m) => m.HrRequestPage), title: 'Request · Naleko People' },
    ],
  },
  // NH-459: the help desk. Every address is in one lazy file.
  { path: 'ask-hr', providers: [{ provide: PpRevealLog, useClass: ApiRevealLog }], loadChildren: () => import('./features/help-desk/help-desk.routes').then((m) => m.ASK_HR_ROUTES) },
  { path: 'help-desk', providers: [{ provide: PpRevealLog, useClass: ApiRevealLog }], loadChildren: () => import('./features/help-desk/help-desk.routes').then((m) => m.HELP_DESK_ROUTES) },
  { path: 'dev/design-system', loadComponent: () => import('./dev/design-system.page').then((m) => m.DesignSystemPage), title: 'Design system · Naleko People' },
  { path: 'dev/parity', loadComponent: () => import('./dev/parity.page').then((m) => m.ParityPage), title: 'Parity · Naleko People' },
  { path: 'dev/site', loadComponent: () => import('./ds/site/gallery.page').then((m) => m.SiteGalleryPage), canActivate: [siteStyles], title: 'Site parts · Naleko People' },
  { path: 'dev/site-landing', loadComponent: () => import('./ds/site/landing.gallery').then((m) => m.SiteLandingGalleryPage), canActivate: [siteStyles], title: 'Landing sections · Naleko People' },
  { path: 'dev/site-learn', loadComponent: () => import('./ds/site/learn/learn.gallery').then((m) => m.SiteLearnGalleryPage), canActivate: [siteStyles], title: 'Learn more page parts · Naleko People' },
  { path: 'dev/site-forms', loadComponent: () => import('./ds/site/forms/forms.gallery').then((m) => m.SiteFormsGalleryPage), canActivate: [siteStyles], title: 'Site form pages · Naleko People' },
  { path: 'dev/site-landing-page', loadComponent: () => import('./ds/site/landing.page').then((m) => m.SiteLandingPage), canActivate: [siteStyles], title: 'Naleko People' },
];

export const routes: Routes = [
  { path: '', providers: [provideEnvironmentInitializer(() => { registerRecruitmentNav(); registerHelpDeskNav(); installTestHook(inject(ModulesService)); })], children: appRoutes },
];
