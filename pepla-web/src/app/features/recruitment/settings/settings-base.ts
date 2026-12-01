import { Directive, OnInit, computed, inject, signal } from '@angular/core';
import type { Crumb } from '../../../ds';
import { HireApi } from '../hire-api';

/** CHAT-03's three lines (D-232.4). */
export const WORDS = {
  group: 'Recruitment settings',
  loadFail: 'We could not load this setting. Try again.',
  saveFail: 'We could not save your change. Try again.',
  saved: 'Saved.',
  reset: 'Reset to defaults',
} as const;

export interface Read { version: number | null; data: any; defaults: any; }

/** Hours as days when they divide by 24, else hours. */
export const asTime = (h: number): string => (h % 24 === 0 ? `${h / 24} ${h === 24 ? 'day' : 'days'}` : `${h} ${h === 1 ? 'hour' : 'hours'}`);
export const whole = (v: string, min: number, max: number): boolean => /^\d+$/.test(v.trim()) && Number(v.trim()) >= min && Number(v.trim()) <= max;
export const label = (v: string): boolean => v.trim().length >= 1 && v.trim().length <= 40;
/** Levels in `order`. */
export const levelsOf = (seniority: any): Array<{ key: string; label: string }> => [...(seniority?.levels ?? [])].sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0));

/**
 * One settings page: reads its own setting and the ones it shows (rule 7), keeps what it read, and sends back the read data
 * with only the fields the Admin changed (rule 4). Nothing saved: the fields start from `defaults` and expected_version is 0.
 */
@Directive()
export abstract class SettingsPage<D> implements OnInit {
  protected readonly api = inject(HireApi);
  protected readonly words = WORDS;
  abstract readonly title: string;
  abstract readonly type: string;
  readonly also: string[] = [];
  readonly description: string | undefined = undefined;

  protected readonly state = signal<'loading' | 'failed' | 'ready'>('loading');
  protected readonly reads = signal<Record<string, Read>>({});
  protected readonly draft = signal<D>({} as D);
  private readonly initial = signal('');
  protected readonly saving = signal(false);
  protected readonly saveFailed = signal(false);
  protected readonly saved = signal(false);

  protected crumbs(): Crumb[] { return [{ label: WORDS.group, link: '/hire/settings' }, { label: this.title, link: `/hire/settings` }]; }
  protected readonly version = computed(() => this.reads()[this.type]?.version ?? null);
  protected readonly changed = computed(() => JSON.stringify(this.draft()) !== this.initial());

  /** The stored data, or the pack when nothing is saved. */
  protected base(type = this.type): any { const r = this.reads()[type]; return r ? structuredClone(r.version === null ? r.defaults ?? {} : r.data ?? {}) : {}; }
  protected abstract fill(): D;
  /** The read data with only the changed fields changed. */
  protected abstract apply(base: any, draft: D, initial: D): any;
  protected bad(_draft: D): boolean { return false; }
  protected resetTo(_defaults: any, draft: D): D { return draft; }

  ngOnInit(): void { void this.load(); }

  async load(): Promise<void> {
    this.state.set('loading');
    const types = [this.type, ...this.also];
    const answers = await Promise.all(types.map((t) => this.api.call<any>('GET', `/v1/config?configType=${encodeURIComponent(t)}&active=true`)));
    if (answers.some((a) => !a || a.status !== 200 || !a.body || typeof a.body !== 'object')) { this.state.set('failed'); return; }
    const reads: Record<string, Read> = {};
    types.forEach((t, i) => { const b = answers[i]!.body; reads[t] = { version: typeof b.version === 'number' ? b.version : null, data: b.data ?? {}, defaults: b.defaults ?? {} }; });
    this.reads.set(reads);
    this.start();
    this.state.set('ready');
  }

  private start(): void { const d = this.fill(); this.draft.set(d); this.initial.set(JSON.stringify(d)); }

  protected patch(f: (d: D) => D): void { this.draft.set(f(structuredClone(this.draft()))); this.saved.set(false); }

  protected reset(): void { this.patch((d) => this.resetTo(structuredClone(this.reads()[this.type]?.defaults ?? {}), d)); }

  async save(): Promise<void> {
    if (this.saving() || !this.changed() || this.bad(this.draft())) return;
    const read = this.reads()[this.type]!;
    const data = this.apply(this.base(), this.draft(), JSON.parse(this.initial()) as D);
    this.saving.set(true);
    this.saveFailed.set(false);
    this.saved.set(false);
    const r = await this.api.call<any>('PUT', `/v1/config/${encodeURIComponent(this.type)}`, { configType: this.type, data, expected_version: read.version ?? 0 });
    this.saving.set(false);
    if (!r || r.status !== 200 || typeof r.body?.version !== 'number') { this.saveFailed.set(true); return; }
    this.reads.update((all) => ({ ...all, [this.type]: { version: r.body.version, data, defaults: read.defaults } }));
    this.start();
    this.saved.set(true);
  }
}
