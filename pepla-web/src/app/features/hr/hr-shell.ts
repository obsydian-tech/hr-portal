import { PpBanner } from '../../ds';
import { PAUSED } from '../../core/paused';
import { CompanyService } from '../../core/company.service';
import { useCompanyFrame } from '../../core/company-colour';
import { CompanyName } from '../../core/company-name';
import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { NavSection, PpAppShell, PpChatList, PpDropdownMenu, PpMenuItem, PpMenuSection, PpSideNavigation, PpTopBar, PpTopNavigation } from '../../ds';
import { APPEARANCE_HEADING, THEME_CHOICES, ThemeService } from '../../core/theme';
import { AuthService } from '../../core/auth/auth.service';
import { DocumentsService } from '../../core/documents/documents.service';
import { RegistrationService } from '../../core/employees/registration.service';
import { BarChoice } from '../../core/bar-choice';
import { TopBar } from '../../core/top-bar';
import { navEntries, sectionsFor } from '../../core/nav';
import { HelpDeskService } from '../../core/help-desk.service';
import { ModulesService } from '../../core/modules.service';
import { Launcher } from '../../core/launcher/launcher';
import { rolesOf } from '../../core/roles';
import { OffersWaiting } from '../recruitment/offers-waiting';
import { CHAT_PAGE, ChatService } from '../hr-assistant/chat.service';
import { HrChat } from '../hr-assistant/assistant-panel';
import { ChatDialogs } from '../hr-assistant/chat-dialogs';

/**
 * The frame for every HR page: sidebar, top bar with the account menu, and the page. ONB-01 gives it
 * one sidebar item (Today), ONB-13 adds Documents to check with the number waiting; later cards add the rest. The account menu holds Sign out.
 */
@Component({
  selector: 'app-hr-shell',
  imports: [PpBanner, RouterOutlet, PpAppShell, PpChatList, PpChatList, PpSideNavigation, PpTopBar, PpTopNavigation, PpDropdownMenu, PpMenuSection, PpMenuItem, HrChat, ChatDialogs, Launcher],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-app-shell>
      @if (paused()) { <pp-banner>{{ pausedWords }}</pp-banner> }
      @if (chat.onPage()) {
        <pp-chat-list [groups]="chat.groups()" [state]="chat.listState()" [canDeleteAll]="chat.canDeleteAll()" [backLink]="chat.returnTo()" [(open)]="menuOpen"
          (newChat)="chat.newChat()" (openChat)="chat.openChat($event)" (retry)="chat.loadList()" (deleteAll)="chat.confirmAll.set(true)" />
      }
      @else if (!top()) { <pp-side-navigation brand="company" [logo]="logo()?.header" [company]="companyName()" [sections]="sections()" [(open)]="menuOpen" /> }
      @if (!top()) { <pp-top-navigation brand="company" [logo]="logo()?.header" [companyColour]="!!colour()" [company]="companyName()" home="/hr" [userName]="userName()" [menuOpen]="menuOpen()" [accountOpen]="accountOpen()" [showLauncher]="true" [launcherOpen]="launcherOpen()" (launcher)="launcherOpen.set(!launcherOpen())" [showAsk]="showAsk()" [waiting]="chat.waiting()" [askOpen]="askOpen()" (ask)="openAsk()" (menu)="menuOpen.set(!menuOpen())" (account)="accountOpen.set(!accountOpen())" /> }
      @if (top()) { <pp-top-navigation [places]="bar.places()" [chats]="chat.onPage()" [(chatsOpen)]="menuOpen" [logo]="logo()?.header" [company]="companyName()" home="/hr" [userName]="userName()" [showAsk]="showAsk()" [waiting]="chat.waiting()" [askOpen]="askOpen()" (ask)="openAsk()" [accountOpen]="accountOpen()" (account)="accountOpen.set(!accountOpen())" /> }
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
          @if (choice.offered) { <button ppMenuItem (click)="swap()">{{ top() ? 'Go back to the old look' : 'Try the new look' }}</button> }
          <button ppMenuItem icon="log-out" (click)="signOut()">Sign out</button>
        </pp-menu-section>
      </pp-menu-section>
    </pp-dropdown-menu>
    <app-launcher [(open)]="launcherOpen" [askLink]="chatPage" />
    <app-chat-dialogs />
    @if (showAsk()) { <app-hr-chat [(open)]="askOpen" (expand)="expand()" /> }
  `,
})
export class HrShell {
  protected readonly choice = inject(BarChoice);
  protected readonly bar = inject(TopBar);
  protected readonly top = computed(() => this.choice.bar() === 'top');
  protected swap(): void {
    this.choice.choose(this.top() ? 'old' : 'top');
    setTimeout(() => this.avatar()?.focus());
  }
  protected readonly companyName = inject(CompanyService).name;
  protected readonly paused = inject(CompanyService).paused;
  protected readonly pausedWords = PAUSED.staff;
  protected readonly colour = useCompanyFrame();
  protected readonly logo = inject(CompanyName).shownLogo;
  private readonly auth = inject(AuthService);
  private readonly desk = inject(HelpDeskService);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  private readonly documents = inject(DocumentsService);
  private readonly registration = inject(RegistrationService);

  /** The number waiting shows once the list has loaded; HR home and the employee page never ask for it. */
  private readonly modulesService = inject(ModulesService);
  private readonly offersWaiting = inject(OffersWaiting);
  protected readonly sections = computed<NavSection[]>(() => {
    const waiting = this.documents.waitingCount();
    const offers = this.offersWaiting.count();
    const { roles, perms } = rolesOf(this.auth.user()?.groups);
    return sectionsFor(navEntries(), { roles, perms, modules: this.modulesService.modules(), facts: this.desk.facts(), paused: this.paused() }, (e) =>
      e.route === '/hr/documents' && waiting !== null ? { count: waiting, countLabel: 'waiting' } : e.route === '/hire/offers' && offers ? { count: offers, countLabel: `${offers} waiting` } : null);
  });
  protected readonly chat = inject(ChatService);
  /** NH-304 rule 7: on a Recruitment page, Ask Batsi only for a person who meets HIRE_ACCESS. */
  protected readonly showAsk = computed(() => !this.paused() && (!this.chat.onRecruitmentPage() || this.chat.recruiter()));
  constructor() {
    this.documents.countOnce();
    effect(() => { if (!this.showAsk()) untracked(() => this.askOpen.set(false)); });
  }
  protected readonly askOpen = signal(false);
  protected readonly launcherOpen = signal(false);
  protected readonly chatPage = CHAT_PAGE;
  protected readonly theme = inject(ThemeService);
  protected readonly appearanceHeading = APPEARANCE_HEADING;
  protected readonly themeChoices = THEME_CHOICES;
  protected readonly menuOpen = signal(false);
  protected readonly accountOpen = signal(false);
  protected readonly userName = () => this.auth.user()?.fullName ?? '';

  /** The avatar button in the top bar: the menu hangs under it and focus returns to it. */
  protected avatar(): HTMLElement | undefined {
    return this.host.querySelector<HTMLElement>('.pp-top-navigation__avatar, .pp-top-bar__account') ?? undefined;
  }

  /** Ask Batsi in the top bar: the side panel. What waits for the person is read now, not on page load. */
  protected openAsk(): void {
    if (this.router.url.split('?')[0] === CHAT_PAGE) return; // the full page is already the chat
    this.askOpen.set(true);
    this.chat.panelOpened();
    void this.chat.loadWaiting();
  }

  /** The panel's Expand button: the same conversation, as a page. */
  protected expand(): void {
    this.askOpen.set(false);
    this.chat.fromPanel();
    void this.router.navigateByUrl(CHAT_PAGE);
  }

  protected async signOut(): Promise<void> {
    this.chat.clear();
    await this.auth.signOut();
    this.documents.forget();
    this.offersWaiting.forget();
    this.registration.clear();
    await this.router.navigateByUrl('/sign-in');
  }
}
