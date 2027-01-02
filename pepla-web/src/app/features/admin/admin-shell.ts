import { PpBanner } from '../../ds';
import { PAUSED } from '../../core/paused';
import { CompanyService } from '../../core/company.service';
import { useCompanyFrame } from '../../core/company-colour';
import { CompanyName } from '../../core/company-name';
import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { NavSection, PpAppShell, PpFlagGroup, PpDropdownMenu, PpMenuItem, PpMenuSection, PpSideNavigation, PpTopNavigation } from '../../ds';
import { APPEARANCE_HEADING, THEME_CHOICES, ThemeService } from '../../core/theme';
import { AuthService } from '../../core/auth/auth.service';
import { landingFor, navEntries, sectionsFor } from '../../core/nav';
import { HelpDeskService } from '../../core/help-desk.service';
import { HelpDeskTodayService } from '../../core/help-desk-today.service';
import { ModulesService } from '../../core/modules.service';
import { Launcher } from '../../core/launcher/launcher';
import { rolesOf } from '../../core/roles';
import { DocumentsService } from '../../core/documents/documents.service';
import { OffersWaiting } from '../recruitment/offers-waiting';

/**
 * CHAT-03: the frame for the Admin area, drawn like the kit's Admin frame: Back to Today, then Settings with the pages
 * that exist. It calls no HR service (no documents to check, no employees list). The account menu holds Sign out.
 */
@Component({
  selector: 'app-admin-shell',
  imports: [PpBanner, RouterOutlet, PpAppShell, PpFlagGroup, PpSideNavigation, PpTopNavigation, PpDropdownMenu, PpMenuSection, PpMenuItem, Launcher],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-app-shell>
      @if (paused()) { <pp-banner>{{ pausedWords }}</pp-banner> }
      <pp-side-navigation brand="company" [logo]="logo()?.header" [company]="companyName()" [sections]="sections()" [(open)]="menuOpen" />
      <pp-top-navigation brand="company" [logo]="logo()?.header" [companyColour]="!!colour()" [company]="companyName()" [home]="today()" [userName]="userName()" [showLauncher]="true" [launcherOpen]="launcherOpen()" (launcher)="launcherOpen.set(!launcherOpen())" [menuOpen]="menuOpen()" [accountOpen]="accountOpen()" (menu)="menuOpen.set(!menuOpen())" (account)="accountOpen.set(!accountOpen())" />
      <router-outlet hidden />
      <pp-flag-group />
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
export class AdminShell {
  protected readonly companyName = inject(CompanyService).name;
  protected readonly paused = inject(CompanyService).paused;
  protected readonly pausedWords = PAUSED.staff;
  protected readonly colour = useCompanyFrame();
  protected readonly logo = inject(CompanyName).shownLogo;
  private readonly auth = inject(AuthService);
  private readonly desk = inject(HelpDeskService);
  private readonly router = inject(Router);
  private readonly modulesService = inject(ModulesService);
  private readonly offersWaiting = inject(OffersWaiting);
  private readonly documents = inject(DocumentsService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  private readonly who = computed(() => {
    const { roles, perms } = rolesOf(this.auth.user()?.groups);
    return { roles, perms, modules: this.modulesService.modules(), facts: this.desk.facts(), paused: this.paused() };
  });
  /** Back to Today goes to the person's own first page: HR home for an admin who is also HR. */
  protected readonly today = computed(() => landingFor(this.who().roles, this.who().perms, []));
  private readonly helpToday = inject(HelpDeskTodayService);
  protected readonly sections = computed<NavSection[]>(() => [
    { items: [{ label: 'Back to Today', icon: 'arrow-left', link: this.today() }] },
    ...sectionsFor(navEntries(), this.who(), (e) => { const n = this.offersWaiting.count(); if (e.route === '/help-desk/questions') return this.helpToday.badge(); return e.route === '/hire/offers' && n ? { count: n, countLabel: `${n} waiting` } : null; }),
  ]);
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
    this.offersWaiting.forget();
    this.documents.forget();
    await this.router.navigateByUrl('/sign-in');
  }
}
