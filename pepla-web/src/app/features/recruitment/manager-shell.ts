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
import { landingFor, navEntries, sectionsFor } from '../../core/nav';
import { HelpDeskService } from '../../core/help-desk.service';
import { HelpDeskTodayService } from '../../core/help-desk-today.service';
import { ModulesService } from '../../core/modules.service';
import { Launcher } from '../../core/launcher/launcher';
import { rolesOf } from '../../core/roles';

/** NH-301 step B. The hiring manager's frame: sidebar, top bar with Modules and the account menu. No HR text, no Ask Batsi, no HR counts. */
@Component({
  selector: 'app-manager-shell',
  imports: [PpBanner, RouterOutlet, PpAppShell, PpSideNavigation, PpTopNavigation, PpDropdownMenu, PpMenuSection, PpMenuItem, Launcher],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-app-shell>
      @if (paused()) { <pp-banner>{{ pausedWords }}</pp-banner> }
      <pp-side-navigation brand="company" [logo]="logo()?.header" [company]="companyName()" [sections]="sections()" [(open)]="menuOpen" />
      <pp-top-navigation brand="company" [logo]="logo()?.header" [companyColour]="!!colour()" [company]="companyName()" [home]="home()" [userName]="userName()" [showLauncher]="true" [launcherOpen]="launcherOpen()" (launcher)="launcherOpen.set(!launcherOpen())" [menuOpen]="menuOpen()" [accountOpen]="accountOpen()" (menu)="menuOpen.set(!menuOpen())" (account)="accountOpen.set(!accountOpen())" />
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
export class ManagerShell {
  protected readonly companyName = inject(CompanyService).name;
  protected readonly paused = inject(CompanyService).paused;
  protected readonly pausedWords = PAUSED.staff;
  protected readonly colour = useCompanyFrame();
  protected readonly logo = inject(CompanyName).shownLogo;
  private readonly auth = inject(AuthService);
  private readonly desk = inject(HelpDeskService);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly modulesService = inject(ModulesService);
  private readonly helpToday = inject(HelpDeskTodayService);
  protected readonly sections = computed<NavSection[]>(() => {
    const questions = this.helpToday.badge();
    const { roles, perms } = rolesOf(this.auth.user()?.groups);
    return sectionsFor(navEntries(), { roles, perms, modules: this.modulesService.modules(), facts: this.desk.facts() }, (e) => (e.route === '/help-desk/questions' ? questions : null));
  });
  /** NH-380: the home link leads to the person's own first page (a manager with Recruitment: My candidates; without it: My team; an employee: their own start). */
  protected readonly home = computed(() => {
    const { roles, perms } = rolesOf(this.auth.user()?.groups);
    return landingFor(roles, perms, [...this.modulesService.modules()]);
  });
  protected readonly theme = inject(ThemeService);
  protected readonly appearanceHeading = APPEARANCE_HEADING;
  protected readonly themeChoices = THEME_CHOICES;
  protected readonly menuOpen = signal(false);
  protected readonly launcherOpen = signal(false);
  protected readonly accountOpen = signal(false);
  protected readonly userName = () => this.auth.user()?.fullName ?? '';
  protected avatar(): HTMLElement | undefined { return this.host.querySelector<HTMLElement>('.pp-top-navigation__avatar') ?? undefined; }
  protected async signOut(): Promise<void> {
    await this.auth.signOut();
    await this.router.navigateByUrl('/sign-in');
  }
}
