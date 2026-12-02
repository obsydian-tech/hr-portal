import { ChangeDetectionStrategy, Component, computed } from '@angular/core';
import { PpButton, PpCard, PpCell, PpConfigVersion, PpFormFooter, PpPageHeader, PpRoleGroup, PpSectionMessage, PpTableDirective, PpTableWrap, PpToggle, PpForm } from '../../../ds';
import { FLAG_TITLES, missingAdded, shownTo, threshold, withAddedRules } from './flag-rules';
import { SettingsPage } from './settings-base';

/** REC-UI-06 step B: the Flags page, drawn from the kit screen "Intelligence rules" (no Actions column, no Published by, no Compare). */

type FlagsDraft = { on: Record<string, boolean> };

@Component({
  selector: 'app-settings-flags',
  imports: [PpButton, PpCard, PpCell, PpConfigVersion, PpForm, PpFormFooter, PpPageHeader, PpRoleGroup, PpSectionMessage, PpTableDirective, PpTableWrap, PpToggle],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-page-header [heading]="title" [breadcrumbs]="crumbs()" />
    @if (state() === 'failed') { <pp-section-message tone="danger">{{ words.loadFail }}</pp-section-message> }
    @if (state() === 'ready') {
      <div ppForm [wide]="true">
        @if (version() !== null) { <pp-config-version [version]="version()!" /> }
        <span class="pp-text pp-text--small pp-text--subtle" role="status">{{ counts() }}</span>
        <pp-card heading="Flags" [level]="2">
          <pp-table-wrap>
            <table ppTable [stack]="true">
              <caption class="pp-visually-hidden">Flags</caption>
              <thead><tr><th scope="col">Flag</th><th scope="col">Threshold</th><th scope="col">Shown to</th><th scope="col">On</th></tr></thead>
              <tbody>
                @for (r of rows(); track r.id) {
                  <tr>
                    <td ppCell label="Flag"><span class="pp-text pp-text--strong">{{ r.title }}</span></td>
                    <td ppCell label="Threshold">{{ r.threshold }}</td>
                    <td ppCell label="Shown to">@if (r.shown.length) { <pp-role-group [roles]="r.shown" [label]="r.title + ' is shown to'" /> }</td>
                    <td ppCell label="On"><pp-toggle [label]="r.title" [stateWord]="true" [end]="false" [value]="draft().on[r.id]" (valueChange)="patch(set(r.id, $event))" /></td>
                  </tr>
                }
              </tbody>
            </table>
          </pp-table-wrap>
        </pp-card>
        @if (saveFailed()) { <pp-section-message tone="danger">{{ words.saveFail }}</pp-section-message> }
        <pp-form-footer [status]="saved() ? words.saved : undefined">
          <button ppButton appearance="primary" type="button" [busy]="saving()" [disabled]="!changed() || saving()" (click)="save()">Save changes</button>
        </pp-form-footer>
      </div>
    }
  `,
})
export class FlagsPage extends SettingsPage<FlagsDraft> {
  readonly title = 'Flags';
  readonly type = 'INTELLIGENCE_RULES';
  override readonly also = ['SLA_THRESHOLDS'];

  /** The rules the engine runs for this company (stored, or the Standard pack when nothing is saved), with a kit title. */
  private listed(): any[] { return withAddedRules(this.base().rules ?? []).filter((r) => FLAG_TITLES[r?.id]); }

  protected readonly rows = computed(() => {
    if (!this.reads()[this.type]) return [];
    const standard: any[] = this.reads()[this.type]!.defaults?.rules ?? [];
    const limits = this.base('SLA_THRESHOLDS');
    return this.listed().map((r) => ({ id: r.id as string, title: FLAG_TITLES[r.id]!, threshold: threshold(r, standard, limits), shown: shownTo(r.targetRoles) }));
  });
  protected readonly counts = computed(() => { const on = this.draft().on ?? {}; const ids = this.rows().map((r) => r.id); return `${ids.length} flags, ${ids.filter((i) => on[i]).length} on`; });

  protected set(id: string, v: boolean) { return (d: FlagsDraft) => ({ on: { ...d.on, [id]: v } }); }
  protected fill(): FlagsDraft { return { on: Object.fromEntries(this.listed().map((r) => [r.id, r.enabled === true])) }; }

  /** The stored rules as stored, in order, with only the switched ones changed, then the built-in gone-quiet copies the list lacked. */
  protected apply(base: any, d: FlagsDraft, i: FlagsDraft): any {
    const stored: any[] = base.rules ?? [];
    const changed = (id: string) => id in d.on && d.on[id] !== i.on[id];
    const missing = missingAdded(stored).map((r) => ({ ...r, enabled: d.on[r.id] ?? r.enabled }));
    base.rules = [...stored.map((r) => (changed(r.id) ? { ...r, enabled: d.on[r.id] } : r)), ...missing];
    return base;
  }
}
