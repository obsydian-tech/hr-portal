import { ChangeDetectionStrategy, Component, computed } from '@angular/core';
import { PpBadge, PpButton, PpCard, PpCardFooter, PpCell, PpConfigVersion, PpDl, PpField, PpForm, PpFormFooter, PpPageHeader, PpSectionMessage, PpTableDirective, PpTableWrap, PpTextField, PpTextFieldGroup, PpToggle } from '../../../ds';
import { SettingsPage, asTime, label, levelsOf, whole } from './settings-base';

/** The seven pages of REC-UI-06 step A, drawn from the kit admin-settings.html. */

const IMPORTS = [PpBadge, PpButton, PpCard, PpCardFooter, PpCell, PpConfigVersion, PpDl, PpField, PpForm, PpFormFooter, PpPageHeader, PpSectionMessage, PpTableDirective, PpTableWrap, PpTextField, PpTextFieldGroup, PpToggle];

// ---------------------------------------------------------------- Stages

type StagesDraft = { screening: boolean };
@Component({
  selector: 'app-settings-stages', imports: IMPORTS, changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-page-header [heading]="title" [description]="description" [breadcrumbs]="crumbs()" />
    @if (state() === 'failed') { <pp-section-message tone="danger">{{ words.loadFail }}</pp-section-message> }
    @if (state() === 'ready') {
      <div ppForm [wide]="true">
        @if (version() !== null) { <pp-config-version [version]="version()!" /> }
        <pp-card heading="Stages" [level]="2">
          <div ppForm>
            <pp-toggle label="Use the Screening stage" [description]="draft().screening ? undefined : offLine" [value]="draft().screening" (valueChange)="patch(set($event))" />
          </div>
        </pp-card>
        <pp-card heading="Time limits" subheading="The most time each stage may take. Change them under Time limits." [level]="2">
          <pp-table-wrap>
            <table ppTable [stack]="true">
              <caption class="pp-visually-hidden">Stages and their time limits</caption>
              <thead><tr><th scope="col">Stage</th><th scope="col">Time limit</th></tr></thead>
              <tbody>
                @for (r of rows(); track r.stage) { <tr><td ppCell label="Stage">{{ r.stage }}</td><td ppCell label="Time limit">{{ r.limit }}</td></tr> }
              </tbody>
            </table>
          </pp-table-wrap>
        </pp-card>
        @if (saveFailed()) { <pp-section-message tone="danger">{{ words.saveFail }}</pp-section-message> }
        <pp-form-footer [status]="saved() ? words.saved : undefined">
          <button ppButton appearance="subtle" icon="rotate-ccw" type="button" (click)="reset()">{{ words.reset }}</button>
          <button ppButton appearance="primary" type="button" [busy]="saving()" [disabled]="!changed() || saving()" (click)="save()">Save changes</button>
        </pp-form-footer>
      </div>
    }
  `,
})
export class StagesPage extends SettingsPage<StagesDraft> {
  readonly title = 'Stages';
  readonly type = 'STAGE_CONFIG';
  override readonly also = ['SLA_THRESHOLDS'];
  override readonly description = 'Turn hiring stages on or off. Candidates skip a stage that is off and move to the next one that is on.';
  protected readonly offLine = 'Off. Candidates skip this stage and go straight to the next one.';
  protected set(v: boolean) { return (d: StagesDraft) => ({ ...d, screening: v }); }
  protected readonly rows = computed(() => {
    const sla = this.base('SLA_THRESHOLDS');
    const t = (k: string) => (typeof sla[k] === 'number' ? asTime(sla[k]) : '');
    const rows = [{ stage: 'Applied', limit: t('APPLIED') }, { stage: 'Screening', limit: this.draft().screening ? t('SCREENING') : 'Off' }, { stage: 'Interview', limit: t('INTERVIEW') }, { stage: 'Offer', limit: t('OFFER') }];
    if (typeof sla['HIRED'] === 'number') rows.push({ stage: 'Hired', limit: t('HIRED') });
    return rows;
  });
  protected fill(): StagesDraft { return { screening: this.base().screening !== false }; }
  protected apply(base: any, d: StagesDraft, i: StagesDraft): any { if (d.screening !== i.screening) base.screening = d.screening; return base; }
  protected override resetTo(D: any, d: StagesDraft): StagesDraft { return { ...d, screening: D.screening !== false }; }
}

// ---------------------------------------------------------------- Seniority levels

type LabelsDraft = { labels: Record<string, string> };
@Component({
  selector: 'app-settings-seniority', imports: IMPORTS, changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-page-header [heading]="title" [breadcrumbs]="crumbs()" />
    @if (state() === 'failed') { <pp-section-message tone="danger">{{ words.loadFail }}</pp-section-message> }
    @if (state() === 'ready') {
      <div ppForm [wide]="true">
        @if (version() !== null) { <pp-config-version [version]="version()!" /> }
        @if (saveFailed()) { <pp-section-message tone="danger">{{ words.saveFail }}</pp-section-message> }
        <pp-card heading="Seniority levels" [level]="2">
          <pp-table-wrap>
            <table ppTable [stack]="true">
              <caption class="pp-visually-hidden">Seniority levels</caption>
              <thead><tr><th scope="col">Level</th><th scope="col">Label</th></tr></thead>
              <tbody>
                @for (l of levels(); track l.key) {
                  <tr>
                    <td ppCell label="Level"><span class="pp-text pp-text--strong">{{ l.label }}</span></td>
                    <td ppCell label="Label">
                      <label class="pp-visually-hidden" [attr.for]="'sn-' + l.key">{{ l.label }} label</label>
                      <input ppTextField class="pp-shrink" [id]="'sn-' + l.key" [value]="draft().labels[l.key]" [attr.aria-invalid]="ok(draft().labels[l.key]) ? null : 'true'" (input)="patch(set(l.key, $any($event.target).value))" />
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </pp-table-wrap>
          <pp-card-footer align="end">
            @if (saved()) { <span class="pp-text pp-text--small" role="status">{{ words.saved }}</span> }
            <button ppButton appearance="primary" type="button" [busy]="saving()" [disabled]="!changed() || saving()" (click)="save()">Save levels</button>
          </pp-card-footer>
        </pp-card>
      </div>
    }
  `,
})
export class SeniorityPage extends SettingsPage<LabelsDraft> {
  readonly title = 'Seniority levels';
  readonly type = 'SENIORITY_PROFILES';
  protected readonly ok = label;
  protected readonly levels = computed(() => levelsOf(this.reads()[this.type] ? this.base() : null));
  protected set(k: string, v: string) { return (d: LabelsDraft) => ({ labels: { ...d.labels, [k]: v } }); }
  protected fill(): LabelsDraft { return { labels: Object.fromEntries(levelsOf(this.base()).map((l) => [l.key, l.label])) }; }
  protected apply(base: any, d: LabelsDraft, i: LabelsDraft): any {
    base.levels = (base.levels ?? []).map((l: any) => (d.labels[l.key] !== i.labels[l.key] ? { ...l, label: d.labels[l.key]!.trim() } : l));
    return base;
  }
  protected override bad(d: LabelsDraft): boolean { return Object.values(d.labels).some((v) => !label(v)); }
}

// ---------------------------------------------------------------- Interviews per level

type PanelDraft = { panel: Record<string, string> };
@Component({
  selector: 'app-settings-interviews', imports: IMPORTS, changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-page-header [heading]="title" [breadcrumbs]="crumbs()" />
    @if (state() === 'failed') { <pp-section-message tone="danger">{{ words.loadFail }}</pp-section-message> }
    @if (state() === 'ready') {
      <div ppForm [wide]="true">
        @if (version() !== null) { <pp-config-version [version]="version()!" /> }
        @if (saveFailed()) { <pp-section-message tone="danger">{{ words.saveFail }}</pp-section-message> }
        <pp-card heading="Interviews per level" [level]="2">
          <pp-table-wrap>
            <table ppTable [stack]="true">
              <caption class="pp-visually-hidden">Interviews per level</caption>
              <thead><tr><th scope="col">Level</th><th scope="col">Interviews</th><th scope="col">Panel size</th></tr></thead>
              <tbody>
                @for (l of levels(); track l.key) {
                  <tr>
                    <td ppCell label="Level"><span class="pp-text pp-text--strong">{{ l.label }}</span></td>
                    <td ppCell label="Interviews">
                      <pp-text-field-group suffix="interviews" [numeric]="true" [fit]="true">
                        <input ppTextField inputmode="numeric" [attr.size]="5" [attr.aria-label]="l.label + ' Interviews'" [value]="count(l.key)" [disabled]="true" />
                      </pp-text-field-group>
                    </td>
                    <td ppCell label="Panel size">
                      <pp-text-field-group suffix="people" [numeric]="true" [fit]="true">
                        <input ppTextField inputmode="numeric" [attr.size]="5" [attr.aria-label]="l.label + ' Panel size'" [value]="draft().panel[l.key]" [attr.aria-invalid]="ok(draft().panel[l.key]) ? null : 'true'" (input)="patch(set(l.key, $any($event.target).value))" />
                      </pp-text-field-group>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </pp-table-wrap>
          <pp-card-footer align="end">
            @if (saved()) { <span class="pp-text pp-text--small" role="status">{{ words.saved }}</span> }
            <button ppButton appearance="primary" type="button" [busy]="saving()" [disabled]="!changed() || saving()" (click)="save()">Save changes</button>
          </pp-card-footer>
        </pp-card>
      </div>
    }
  `,
})
export class InterviewsPage extends SettingsPage<PanelDraft> {
  readonly title = 'Interviews per level';
  readonly type = 'PANEL_CONFIG';
  override readonly also = ['INTERVIEW_TYPES', 'SENIORITY_PROFILES'];
  protected ok(v: string | undefined): boolean { return whole(v ?? '', 1, 20); }
  protected readonly levels = computed(() => (this.reads()['SENIORITY_PROFILES'] ? levelsOf(this.base('SENIORITY_PROFILES')) : []));
  protected count(k: string): string { const r = this.base('INTERVIEW_TYPES').requiredByLevel?.[k]; return String(Array.isArray(r) ? r.length : 0); }
  protected set(k: string, v: string) { return (d: PanelDraft) => ({ panel: { ...d.panel, [k]: v } }); }
  protected fill(): PanelDraft {
    const p = this.base().panelSize ?? {};
    return { panel: Object.fromEntries(levelsOf(this.base('SENIORITY_PROFILES')).map((l) => [l.key, p[l.key] === undefined ? '' : String(p[l.key])])) };
  }
  protected apply(base: any, d: PanelDraft, i: PanelDraft): any {
    const changed = Object.keys(d.panel).filter((k) => d.panel[k] !== i.panel[k]);
    if (changed.length) base.panelSize = { ...(base.panelSize ?? {}), ...Object.fromEntries(changed.map((k) => [k, Number(d.panel[k]!.trim())])) };
    return base;
  }
  protected override bad(d: PanelDraft): boolean { return Object.values(d.panel).some((v) => !this.ok(v)); }
}

// ---------------------------------------------------------------- What the panel scores

@Component({
  selector: 'app-settings-scoring', imports: IMPORTS, changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-page-header [heading]="title" [breadcrumbs]="crumbs()" />
    @if (state() === 'failed') { <pp-section-message tone="danger">{{ words.loadFail }}</pp-section-message> }
    @if (state() === 'ready') {
      <div ppForm [wide]="true">
        @if (version() !== null) { <pp-config-version [version]="version()!" /> }
        <pp-card heading="What the panel scores" [level]="2">
          <div ppForm>
            @for (c of criteria(); track c.key) { <pp-toggle [label]="c.label" [value]="true" [disabled]="true" /> }
          </div>
        </pp-card>
        <pp-card heading="Scale" [level]="2">
          <dl ppDl>
            @for (s of scale; track $index) { <dt>{{ $index + 1 }}</dt><dd>{{ s }}</dd> }
          </dl>
        </pp-card>
      </div>
    }
  `,
})
export class ScoringPage extends SettingsPage<object> {
  readonly title = 'What the panel scores';
  readonly type = 'SCORING_WEIGHTS';
  protected readonly scale = ['1 out of 5, poor', '2 out of 5, fair', '3 out of 5, good', '4 out of 5, strong', '5 out of 5, excellent'];
  protected readonly criteria = computed<Array<{ key: string; label: string }>>(() => (this.reads()[this.type] ? this.base().defaultCriteria ?? [] : []));
  protected fill(): object { return {}; }
  protected apply(base: any): any { return base; }
}

// ---------------------------------------------------------------- Not hired

const REASONS: Array<[string, string]> = [['NOT_RIGHT_SKILLS', 'Not the right skills'], ['NOT_RIGHT_EXPERIENCE', 'Not the right experience'], ['CHOSE_ANOTHER', 'Chose another candidate'], ['WITHDREW', 'Candidate withdrew'], ['SALARY_MISMATCH', 'Salary did not match'], ['DID_NOT_ATTEND', 'Did not attend'], ['ROLE_CLOSED', 'Role closed'], ['OTHER', 'Other']];
type SecondDraft = { second: Record<string, boolean> };
@Component({
  selector: 'app-settings-not-hired', imports: IMPORTS, changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-page-header [heading]="title" [description]="description" [breadcrumbs]="crumbs()" />
    @if (state() === 'failed') { <pp-section-message tone="danger">{{ words.loadFail }}</pp-section-message> }
    @if (state() === 'ready') {
      <div ppForm [wide]="true">
        @if (version() !== null) { <pp-config-version [version]="version()!" /> }
        <pp-card heading="Not hired" [level]="2">
          <div ppForm>
            @for (r of reasons; track r[0]) { <pp-toggle [label]="r[1]" [value]="true" [disabled]="true" /> }
          </div>
        </pp-card>
        <pp-card heading="Second confirmation" [level]="2">
          <div ppForm>
            @for (l of levels(); track l.key) { <pp-toggle [label]="l.label" [value]="draft().second[l.key]" (valueChange)="patch(set(l.key, $event))" /> }
          </div>
        </pp-card>
        @if (saveFailed()) { <pp-section-message tone="danger">{{ words.saveFail }}</pp-section-message> }
        <pp-form-footer [status]="saved() ? words.saved : undefined">
          <button ppButton appearance="subtle" icon="rotate-ccw" type="button" (click)="reset()">{{ words.reset }}</button>
          <button ppButton appearance="primary" type="button" [busy]="saving()" [disabled]="!changed() || saving()" (click)="save()">Save changes</button>
        </pp-form-footer>
      </div>
    }
  `,
})
export class NotHiredPage extends SettingsPage<SecondDraft> {
  readonly title = 'Not hired';
  readonly type = 'REJECTION_RULES';
  override readonly also = ['SENIORITY_PROFILES'];
  override readonly description = 'Not hired always carries a reason.';
  protected readonly reasons = REASONS;
  protected readonly levels = computed(() => (this.reads()['SENIORITY_PROFILES'] ? levelsOf(this.base('SENIORITY_PROFILES')) : []));
  protected set(k: string, v: boolean) { return (d: SecondDraft) => ({ second: { ...d.second, [k]: v } }); }
  protected fill(): SecondDraft { const s = this.base().secondConfirmation ?? {}; return { second: Object.fromEntries(levelsOf(this.base('SENIORITY_PROFILES')).map((l) => [l.key, s[l.key] === true])) }; }
  protected apply(base: any, d: SecondDraft, i: SecondDraft): any {
    const changed = Object.keys(d.second).filter((k) => d.second[k] !== i.second[k]);
    if (changed.length) base.secondConfirmation = { ...(base.secondConfirmation ?? {}), ...Object.fromEntries(changed.map((k) => [k, d.second[k]])) };
    return base;
  }
  protected override resetTo(D: any, d: SecondDraft): SecondDraft { return { second: Object.fromEntries(Object.keys(d.second).map((k) => [k, D.secondConfirmation?.[k] === true])) }; }
}

// ---------------------------------------------------------------- Time limits

type LimitsDraft = { APPLIED: string; INTERVIEW: string };
@Component({
  selector: 'app-settings-time-limits', imports: IMPORTS, changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-page-header [heading]="title" [breadcrumbs]="crumbs()" />
    @if (state() === 'failed') { <pp-section-message tone="danger">{{ words.loadFail }}</pp-section-message> }
    @if (state() === 'ready') {
      <div ppForm [wide]="true">
        @if (version() !== null) { <pp-config-version [version]="version()!" /> }
        <pp-card heading="Time limits" subheading="The most time each step may take" [level]="2">
          <div ppForm [wide]="true">
            @for (f of fields; track f.key) {
              <pp-field [label]="f.label" [row]="true" [help]="hint(draft()[f.key])">
                <pp-text-field-group suffix="hours" [numeric]="true" [fit]="true">
                  <input ppTextField inputmode="numeric" [attr.size]="5" [value]="draft()[f.key]" [attr.aria-invalid]="ok(draft()[f.key]) ? null : 'true'" (input)="patch(set(f.key, $any($event.target).value))" />
                </pp-text-field-group>
              </pp-field>
            }
          </div>
        </pp-card>
        @if (saveFailed()) { <pp-section-message tone="danger">{{ words.saveFail }}</pp-section-message> }
        <pp-form-footer [status]="saved() ? words.saved : undefined">
          <button ppButton appearance="subtle" icon="rotate-ccw" type="button" (click)="reset()">{{ words.reset }}</button>
          <button ppButton appearance="primary" type="button" [busy]="saving()" [disabled]="!changed() || saving()" (click)="save()">Save changes</button>
        </pp-form-footer>
      </div>
    }
  `,
})
export class TimeLimitsPage extends SettingsPage<LimitsDraft> {
  readonly title = 'Time limits';
  readonly type = 'SLA_THRESHOLDS';
  protected readonly fields: Array<{ key: keyof LimitsDraft; label: string }> = [{ key: 'APPLIED', label: 'First contact' }, { key: 'INTERVIEW', label: 'Interview' }];
  protected ok(v: string): boolean { return whole(v, 1, 720); }
  protected hint(v: string): string | undefined { return this.ok(v) ? asTime(Number(v.trim())) : undefined; }
  protected set(k: keyof LimitsDraft, v: string) { return (d: LimitsDraft) => ({ ...d, [k]: v }); }
  protected fill(): LimitsDraft { const b = this.base(); return { APPLIED: b.APPLIED === undefined ? '' : String(b.APPLIED), INTERVIEW: b.INTERVIEW === undefined ? '' : String(b.INTERVIEW) }; }
  protected apply(base: any, d: LimitsDraft, i: LimitsDraft): any {
    for (const k of ['APPLIED', 'INTERVIEW'] as const) if (d[k] !== i[k]) base[k] = Number(d[k].trim());
    return base;
  }
  protected override bad(d: LimitsDraft): boolean { return !this.ok(d.APPLIED) || !this.ok(d.INTERVIEW); }
  protected override resetTo(D: any, d: LimitsDraft): LimitsDraft { return { APPLIED: D.APPLIED === undefined ? d.APPLIED : String(D.APPLIED), INTERVIEW: D.INTERVIEW === undefined ? d.INTERVIEW : String(D.INTERVIEW) }; }
}

// ---------------------------------------------------------------- Mood scale

type MoodDraft = { labels: string[] };
@Component({
  selector: 'app-settings-mood', imports: IMPORTS, changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-page-header [heading]="title" [breadcrumbs]="crumbs()" />
    @if (state() === 'failed') { <pp-section-message tone="danger">{{ words.loadFail }}</pp-section-message> }
    @if (state() === 'ready') {
      <div ppForm [wide]="true">
        @if (version() !== null) { <pp-config-version [version]="version()!" /> }
        <pp-card heading="Mood scale" [level]="2">
          <div ppForm>
            <ol class="pp-stack pp-gap-100">
              @for (m of draft().labels; track $index) {
                <li>
                  <div class="pp-inline pp-gap-100 pp-inline--nowrap">
                    <pp-badge [count]="$index + 1" aria-hidden="true" />
                    <div class="pp-grow--field">
                      <label class="pp-visually-hidden" [attr.for]="'md-' + $index">Mood {{ $index + 1 }}</label>
                      <input ppTextField [id]="'md-' + $index" [value]="m" [attr.aria-invalid]="ok(m) ? null : 'true'" (input)="patch(set($index, $any($event.target).value))" />
                    </div>
                  </div>
                </li>
              }
            </ol>
          </div>
        </pp-card>
        @if (saveFailed()) { <pp-section-message tone="danger">{{ words.saveFail }}</pp-section-message> }
        <pp-form-footer [status]="saved() ? words.saved : undefined">
          <button ppButton appearance="subtle" icon="rotate-ccw" type="button" (click)="reset()">{{ words.reset }}</button>
          <button ppButton appearance="primary" type="button" [busy]="saving()" [disabled]="!changed() || saving()" (click)="save()">Save changes</button>
        </pp-form-footer>
      </div>
    }
  `,
})
export class MoodPage extends SettingsPage<MoodDraft> {
  readonly title = 'Mood scale';
  readonly type = 'SENTIMENT_SCALE';
  protected readonly ok = label;
  protected set(n: number, v: string) { return (d: MoodDraft) => ({ labels: d.labels.map((x, i) => (i === n ? v : x)) }); }
  protected fill(): MoodDraft { return { labels: (this.base().moods ?? []).map((m: any) => String(m.label ?? '')) }; }
  protected apply(base: any, d: MoodDraft, i: MoodDraft): any {
    base.moods = (base.moods ?? []).map((m: any, n: number) => (d.labels[n] !== i.labels[n] ? { ...m, label: d.labels[n]!.trim() } : m));
    return base;
  }
  protected override bad(d: MoodDraft): boolean { return d.labels.some((v) => !label(v)); }
  protected override resetTo(D: any, d: MoodDraft): MoodDraft {
    const moods = this.base().moods ?? [];
    return { labels: d.labels.map((x, n) => D.moods?.find((m: any) => m.key === moods[n]?.key)?.label ?? x) };
  }
}
