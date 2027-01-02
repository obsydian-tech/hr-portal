import { PpBanner } from '../../ds';
import { PAUSED } from '../../core/paused';
import { CompanyService } from '../../core/company.service';
import { useCompanyFrame } from '../../core/company-colour';
import { CompanyName } from '../../core/company-name';
import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { NavSection, PpAppShell, PpDropdownMenu, PpMenuItem, PpMenuSection, PpSideNavigation, PpTopNavigation } from '../../ds';
import { APPEARANCE_HEADING, THEME_CHOICES, ThemeService } from '../../core/theme';
import { AuthService } from '../../core/auth/auth.service';
import { StartService } from '../../core/start/start.service';
import { MyDocumentsService } from '../../core/start/my-documents.service';
import { navEntries, sectionsFor } from '../../core/nav';
import { HelpDeskService } from '../../core/help-desk.service';
import { HelpDeskTodayService } from '../../core/help-desk-today.service';
import { ModulesService } from '../../core/modules.service';
import { Launcher } from '../../core/launcher/launcher';
import { ROLE, rolesOf } from '../../core/roles';
import { OffersWaiting } from '../recruitment/offers-waiting';

/**
 * The frame for a new employee's own pages: sidebar, top bar with the account menu, and the page.
 * ONB-05 gives it one sidebar item, Today. Later cards add the pages they build. The account menu holds Sign out.
 * There is no bell: employees have no notifications yet.
 */
@Component({
  selector: 'app-employee-shell',
  imports: [PpBanner, RouterOutlet, PpAppShell, PpSideNavigation, PpTopNavigation, PpDropdownMenu, PpMenuSection, PpMenuItem, Launcher],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-app-shell>
      @if (staffPaused()) { <pp-banner>{{ pausedWords }}</pp-banner> }
      <pp-side-navigation brand="company" [logo]="logo()?.header" [company]="companyName()" [sections]="sections()" [(open)]="menuOpen" />
      <pp-top-navigation brand="company" [logo]="logo()?.header" [companyColour]="!!colour()" [company]="companyName()" home="/start" [userName]="userName()" [showLauncher]="true" [launcherOpen]="launcherOpen()" (launcher)="launcherOpen.set(!launcherOpen())" [menuOpen]="menuOpen()" [accountOpen]="accountOpen()" (menu)="menuOpen.set(!menuOpen())" (account)="accountOpen.set(!accountOpen())" />
      <router-outlet hidden />
    </pp-app-shell>
    <pp-dropdown-menu [trigger]="false" [(open)]="accountOpen" [origin]="avatar()" [returnTo]="avatar()" label="Your account">
      <pp-menu-section [heading]="userName()">
        <pp-menu-section [heading]="appearanceHeading">
          @for (option of themeChoices; track option.value) {
            <button ppMenuItem [checked]="theme.choice() === option.value" (click)="theme.choose(option.value)">{{ option.label }}</button>
          }
        </pp-menu-section>
        <pp-menu-section>
          <button ppMenuItem icon="log-out" (click)="signOut()">Sign out</button>
        </pp-menu-section>
      </pp-menu-section>
    </pp-dropdown-menu>
    <app-launcher [(open)]="launcherOpen" />
  `,
})
export class EmployeeShell {
  protected readonly companyName = inject(CompanyService).name;
  private readonly pausedNow = inject(CompanyService).paused;
  protected readonly pausedWords = PAUSED.staff;
  protected readonly staffPaused = computed(() => this.pausedNow() && rolesOf(this.auth.user()?.groups).roles.some((r) => r !== ROLE.employee));
  protected readonly colour = useCompanyFrame();
  protected readonly logo = inject(CompanyName).shownLogo;
  private readonly auth = inject(AuthService);
  private readonly desk = inject(HelpDeskService);
  private readonly router = inject(Router);
  private readonly start = inject(StartService);
  private readonly documents = inject(MyDocumentsService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /** Only pages that exist: Documents, My onboarding, My details and Help come with their cards. */
  private readonly modulesService = inject(ModulesService);
  private readonly offersWaiting = inject(OffersWaiting);
  private readonly helpToday = inject(HelpDeskTodayService);
  protected readonly sections = computed<NavSection[]>(() => {
    const { roles, perms } = rolesOf(this.auth.user()?.groups);
    const offers = this.offersWaiting.count();
    const questions = this.helpToday.badge();
    return sectionsFor(navEntries(), { roles, perms, modules: this.modulesService.modules(), facts: this.desk.facts() }, (e) => (e.route === '/help-desk/questions' ? questions : e.route === '/hire/offers' && offers ? { count: offers, countLabel: `${offers} waiting` } : null));
  });
  protected readonly company = computed(() => this.start.company());
  protected readonly theme = inject(ThemeService);
  protected readonly appearanceHeading = APPEARANCE_HEADING;
  protected readonly themeChoices = THEME_CHOICES;
  protected readonly menuOpen = signal(false);
  protected readonly launcherOpen = signal(false);
  protected readonly accountOpen = signal(false);
  protected readonly userName = () => this.auth.user()?.fullName ?? '';

  protected avatar(): HTMLElement | undefined {
    return this.host.querySelector<HTMLElement>('.pp-top-navigation__avatar') ?? undefined;
  }

  protected async signOut(): Promise<void> {
    await this.auth.signOut();
    this.start.forget();
    this.documents.forget();
    this.offersWaiting.forget();
    await this.router.navigateByUrl('/sign-in');
  }
}
