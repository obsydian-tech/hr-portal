import type { BrowserContext, FileChooser, Locator, Page, Route } from '@playwright/test';
import { ON_DEV } from '../fixtures';
import type { ModulesFake } from '../mod-02/modules-fake';
import { WHO, requestProblems, type Co, type Who } from '../rec-ui/harness';
import { expect, main, test as recordTest } from '../rec-ui-02/record';
import { MGR, test as managerTest } from '../nh-301-b/world';

/**
 * NH-321 step B · The CV card on the candidate record: the words, the stand-in of step A's five CV routes and of the file store, and the page
 * helpers of nh-321-page.spec.ts (lock acceptance-lock/nh-321-page). Spec: onboarding-cards/specs/NH-321.md, D-321.18 to D-321.20, "Screen
 * words", "Step B lock nh-321-page". Choices where the spec is silent: cards/nh-321-page.md (T-321B.x).
 *
 * The stand-in answers as lambda/candidateCv does on develop 0c8c4826, NH-442 included (contract: api/openapi.yaml, D-321.6 to D-321.14):
 *   GET    /v1/candidates/{id}/cv              { cv: null } or the facts with `can_change`; never a key or a link.
 *   POST   /v1/candidates/{id}/cv/upload-link  { file_name, content_type, file_size } -> { upload_url, key, expires_in: 900 }.
 *   PUT    /v1/candidates/{id}/cv              { key, file_name }, only for a key whose file arrived -> { cv: { facts, no can_change } }.
 *   POST   /v1/candidates/{id}/cv/open         -> { url, expires_in: 300 }.
 *   DELETE /v1/candidates/{id}/cv              -> { cv: null }.
 *   PUT    the upload link (the file store)    403 unless the type and size are the ones the link was made for, or if a sign-in token travels.
 *   GET    the open link                       a small page, so a test can read the new tab.
 * Recruiters of the candidate's company do all five; the role's hiring manager reads and opens; anyone else is 403 on a write, 404 on a read.
 * It is installed after the older stand-ins on the same browser context, so it answers these routes first and no older file moves.
 * Nothing here calls Bedrock or any paid AI. Every company, person and file is invented.
 */

export const PDF = 'application/pdf';
export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const LIMIT = 5 * 1024 * 1024;

export const CW = {
  title: 'CV',
  none: 'No CV yet.',
  upload: 'Upload a PDF or Word file',
  tooBig: 'Too big. The limit is 5 MB.',
  open: 'Open',
  replace: 'Replace',
  remove: 'Remove',
  removeFile: (name: string) => `Remove ${name}`,
  removeTitle: (name: string) => `Remove ${name}?`,
  cancel: 'Cancel',
  cancelUpload: (name: string) => `Cancel upload of ${name}`,
  uploading: /^Uploading, \d{1,3}%$/,
  added: (day: string, by: string) => `Added ${day} by ${by}`,
  wrongType: (name: string) => `${name} couldn't be accepted. Save it as a new PDF and upload it again.`, // NH-477 (D-446.15)
  oldWord: (name: string) => `${name} is an old Word file. Save it as a PDF and try again.`,
  saveFail: 'Your change could not be saved. Try again.',
  loadFail: 'The CV could not be loaded.',
  tryAgain: 'Try again',
} as const;

export type Cv = { file_name: string; content_type: string; size: number; added_at: string; added_by_name: string };
/** The CV of the kit's screen: 212 KB, added at 00:30 on 21 Dec in Johannesburg (20 Dec in UTC). */
export const KIT_CV: Cv = { file_name: 'bongani-mthembu-cv.pdf', content_type: PDF, size: 217_088, added_at: '2026-12-20T22:30:00.000Z', added_by_name: 'Thandeka Dlamini' };
export const KIT_ADDED = CW.added('21 Dec 2026', 'Thandeka Dlamini');

/** NH-442: the name's ending goes with the type, in any letter case. */
const nameFits = (name: string, type: string): boolean => (type === PDF ? /\.pdf$/i : /\.docx$/i).test(name);

export type Step = 'read' | 'link' | 'put' | 'save' | 'open' | 'remove';
export type CvCall = { step: Step; id: string; method: string; path: string; search: string; headers: Record<string, string>; body: unknown; hasBody: boolean; email: string | null; status: number };
export type CvRefusal = { status?: number; body?: unknown; abort?: boolean; hold?: boolean; once?: boolean };

const UPLOADS = 'nh321-cv-uploads.s3.af-south-1.amazonaws.com';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type, idempotency-key', 'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS' };
const S3_CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, PUT, POST, HEAD' };
const PATH = /\/v1\/candidates\/([^/]+)\/cv(\/open|\/upload-link)?$/;
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;

export type Relation = 'recruiter' | 'hiringManager' | null;

export class CvFake {
  readonly calls: CvCall[] = [];
  readonly contractErrors: string[] = [];
  /** The CV each candidate has (no entry: none yet). */
  readonly cvs = new Map<string, Cv>();
  /** What a save writes as the moment it was added: 3 Nov in Johannesburg, 2 Nov in UTC, and never the page's own clock. */
  addedAt = '2026-11-02T22:15:00.000Z';
  private readonly refusals = new Map<Step, CvRefusal>();
  private readonly held: Array<{ step: Step; go: () => void }> = [];
  private readonly links = new Map<string, { id: string; key: string; type: string; size: number; arrived: boolean }>();
  readonly openLinks: string[] = [];
  private seq = 0;

  constructor(private readonly personOf: (sub: string) => Who | null, private readonly relation: (who: Who, id: string) => Relation, private readonly modulesOf: (co: Co) => string[]) {}

  refuse(step: Step, r: CvRefusal): void { this.refusals.set(step, { once: true, ...r }); }
  lift(): void { this.refusals.clear(); }
  release(): void { for (const h of this.held.splice(0)) h.go(); }
  get heldCount(): number { return this.held.length; }
  of(step: Step, id?: string): CvCall[] { return this.calls.filter((c) => c.step === step && (!id || c.id === id)); }
  /** Every call that is not the read, in order. */
  get acts(): string[] { return this.calls.filter((c) => c.step !== 'read').map((c) => c.step); }

  async install(context: BrowserContext): Promise<void> {
    await context.route((url) => PATH.test(url.pathname), (route) => this.api(route));
    await context.route((url) => url.hostname === UPLOADS, (route) => this.store(route));
  }

  /** A refusal set for this step: waits, drops or answers. True when it was the answer. */
  private async refused(route: Route, call: CvCall, cors: Record<string, string>): Promise<boolean> {
    const r = this.refusals.get(call.step);
    if (!r) return false;
    if (r.once) this.refusals.delete(call.step);
    if (r.hold) await new Promise<void>((go) => this.held.push({ step: call.step, go }));
    if (r.abort) { call.status = -1; await route.abort('internetdisconnected').catch(() => undefined); return true; }
    if (r.status === undefined) return false;
    await this.send(route, call, r.status, r.body ?? { error: 'Something went wrong' }, cors);
    return true;
  }

  private async send(route: Route, call: CvCall, status: number, body: unknown, cors: Record<string, string> = CORS): Promise<void> {
    call.status = status;
    // A request the page gave up on (Cancel) has nobody left to answer.
    await route.fulfill({ status, headers: { ...cors, 'cache-control': 'no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => undefined);
  }

  private async api(route: Route): Promise<void> {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const url = new URL(request.url());
    const m = PATH.exec(url.pathname)!;
    const id = decodeURIComponent(m[1]!);
    const steps: Record<string, Step> = { 'GET ': 'read', 'PUT ': 'save', 'DELETE ': 'remove', 'POST /open': 'open', 'POST /upload-link': 'link' };
    const step = steps[`${request.method()} ${m[2] ?? ''}`];
    const headers = request.headers();
    const text = request.postData();
    let body: unknown = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = text; }
    const sub = JWT.test(headers['authorization'] ?? '') ? subOf(headers['authorization']!) : null;
    const who = sub ? this.personOf(sub) : null;
    const call: CvCall = { step: step ?? 'read', id, method: request.method(), path: url.pathname, search: url.search, headers, body, hasBody: text !== null, email: who?.email ?? null, status: 0 };
    this.calls.push(call);
    const wrong = requestProblems(call.method, call.path, Object.fromEntries(url.searchParams));
    if (!step || wrong.length) { this.contractErrors.push(...wrong, ...(step ? [] : [`${call.method} ${call.path}: no such CV route`])); return this.send(route, call, 404, { message: 'Not Found' }); }
    if (await this.refused(route, call, CORS)) return;
    if (!sub) return this.send(route, call, 401, { message: 'Unauthorized' });
    if (!who) return this.send(route, call, 403, { error: 'Forbidden' });
    const recruiter = who.groups.includes('hr_staff') && who.groups.includes('perm-recruitment');
    if (['link', 'save', 'remove'].includes(step) && !recruiter) return this.send(route, call, 403, { error: 'Forbidden' });
    const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    if (['tenant_id', 'tenantId', 'candidate_id', 'role_id'].some((k) => k in b)) return this.send(route, call, 400, { error: 'Bad request', code: 'NOT_ALLOWED' });
    if (!this.modulesOf(who.company).includes('recruitment')) return this.send(route, call, 403, { error: 'Forbidden' });
    const rel = this.relation(who, id);
    if (!rel) return this.send(route, call, 404, { error: 'Not found' });
    const cv = this.cvs.get(id);
    switch (step) {
      case 'read': return this.send(route, call, 200, { cv: cv ? { ...cv, can_change: rel === 'recruiter' } : null });
      case 'link': {
        const field = (f: string) => this.send(route, call, 400, { error: 'Bad request', code: 'INVALID_FIELD', field: f });
        const name = b['file_name'], type = b['content_type'], size = b['file_size'];
        if (typeof name !== 'string' || name.length < 1 || name.length > 200 || !/\.(pdf|docx)$/i.test(name)) return field('file_name');
        if (type !== PDF && type !== DOCX) return field('content_type');
        if (!nameFits(name, type)) return field('file_name');
        if (typeof size !== 'number' || !Number.isInteger(size) || size < 1 || size > LIMIT) return field('file_size');
        const key = `recruitment/tnt/candidates/${id}/cv/01JNH321CV${String(++this.seq).padStart(16, '0')}`;
        const upload_url = `https://${UPLOADS}/${key}?X-Amz-Expires=900&X-Amz-SignedHeaders=content-length%3Bcontent-type%3Bhost&X-Amz-Signature=up${this.seq}`;
        this.links.set(upload_url, { id, key, type, size, arrived: false });
        return this.send(route, call, 200, { upload_url, key, expires_in: 900 });
      }
      case 'save': {
        const link = [...this.links.values()].find((l) => l.key === b['key'] && l.id === id);
        if (!link?.arrived) return this.send(route, call, 400, { error: 'Bad request', code: 'INVALID_KEY' });
        if (typeof b['file_name'] !== 'string' || !nameFits(b['file_name'], link.type)) return this.send(route, call, 400, { error: 'Bad request', code: 'INVALID_FIELD', field: 'file_name' });
        const saved: Cv = { file_name: b['file_name'], content_type: link.type, size: link.size, added_at: this.addedAt, added_by_name: who.full };
        this.cvs.set(id, saved);
        return this.send(route, call, 200, { cv: { ...saved } });
      }
      case 'open': {
        if (!cv) return this.send(route, call, 404, { error: 'Not found' });
        const link = `https://${UPLOADS}/open/${id}?versionId=v1&X-Amz-Expires=300&X-Amz-Signature=open${++this.seq}`;
        this.openLinks.push(link);
        return this.send(route, call, 200, { url: link, expires_in: 300 });
      }
      case 'remove':
        if (!cv) return this.send(route, call, 404, { error: 'Not found' });
        this.cvs.delete(id);
        return this.send(route, call, 200, { cv: null });
      default: return;
    }
  }

  private async store(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: S3_CORS });
    if (request.method() === 'GET') {
      const known = this.openLinks.includes(request.url());
      return route.fulfill({ status: known ? 200 : 403, headers: { 'content-type': 'text/html' }, body: known ? '<!doctype html><title>stored CV</title><p>stored CV</p>' : 'AccessDenied' });
    }
    const link = this.links.get(request.url());
    const headers = await request.allHeaders();
    const bytes = request.postDataBuffer() ?? Buffer.alloc(0);
    const call: CvCall = { step: 'put', id: link?.id ?? '', method: request.method(), path: url.pathname, search: url.search, headers, body: bytes, hasBody: bytes.length > 0, email: null, status: 0 };
    this.calls.push(call);
    if (await this.refused(route, call, S3_CORS)) return;
    if (request.method() !== 'PUT' || !link || headers['authorization'] || headers['content-type'] !== link.type || bytes.length !== link.size) return this.send(route, call, 403, { Code: 'SignatureDoesNotMatch' }, S3_CORS);
    link.arrived = true;
    return this.send(route, call, 200, {}, S3_CORS);
  }
}

function subOf(authorization: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(authorization.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch { return null; }
}

const isRecruiter = (w: Who) => w.groups.includes('hr_staff') && w.groups.includes('perm-recruitment');

// ---------------------------------------------------------------- the fixtures
type Fx = { cv: CvFake | null };
/** For Recruiters: the harness world and the record stand-in (support/rec-ui-02/record.ts). */
export const test = recordTest.extend<Fx>({
  cv: [
    async ({ context, cognito, modules, hire, record }, use) => {
      if (ON_DEV) return use(null);
      const people = Object.values(WHO) as Who[];
      const fake = new CvFake(
        (sub) => people.find((w) => cognito!.subOf(w.email) === sub) ?? null,
        (w, id) => { const c = hire!.world.cands.find((x) => x.id === id); return c && isRecruiter(w) && record!.companyOf(c) === w.company ? 'recruiter' : null; },
        (co) => (modules as ModulesFake).answers[co],
      );
      await fake.install(context);
      await use(fake);
      expect(fake.contractErrors, 'every CV request matches api/openapi.yaml').toEqual([]);
    },
    { auto: true },
  ],
});
/** For hiring managers: NH-301 step B's world (support/nh-301-b/world.ts), whose record route this file leaves alone. */
export const mgrTest = managerTest.extend<Fx>({
  cv: [
    async ({ context, cognito, modules, hire, mgr }, use) => {
      if (ON_DEV) return use(null);
      const people = Object.values(MGR) as Who[];
      const fake = new CvFake(
        (sub) => people.find((w) => cognito!.subOf(w.email) === sub) ?? null,
        (w, id) => {
          const c = hire!.world.cands.find((x) => x.id === id);
          const co = c ? (hire!.world.roles.find((r) => r.role_id === c.role_id)?.company ?? c.company) : null;
          return c && co === w.company && mgr!.extra.get(id)?.hm.toLowerCase() === w.email.toLowerCase() ? 'hiringManager' : null;
        },
        (co) => (modules as ModulesFake).answers[co],
      );
      await fake.install(context);
      await use(fake);
      expect(fake.contractErrors, 'every CV request matches api/openapi.yaml').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

// ---------------------------------------------------------------- page helpers
/** The card: a design system card whose level 2 heading is "CV". */
export const cvCard = (page: Page): Locator => main(page).locator('.pp-card').filter({ has: page.getByRole('heading', { level: 2, name: CW.title, exact: true }) });
export const cvButton = (page: Page, name: string): Locator => cvCard(page).getByRole('button', { name, exact: true });
/** The row of one file, by its name. */
export const fileRow = (page: Page, name: string): Locator => cvCard(page).getByRole('listitem').filter({ hasText: name });
export const removeDialog = (page: Page): Locator => page.getByRole('dialog').or(page.getByRole('alertdialog')).filter({ has: page.getByRole('heading', { name: /^Remove .+\?$/ }) });
export const chooseLabel = (page: Page): Locator => cvCard(page).locator('.pp-file-upload__browse').filter({ visible: true });
/** The first upload's file input, in the card. */
export const fileInput = (page: Page): Locator => cvCard(page).locator('input[type="file"]');

export type Upload = { name: string; mimeType: string; buffer: Buffer };
export const fileOf = (name: string, mimeType: string, size: number, head = '%PDF-1.7\n'): Upload => ({ name, mimeType, buffer: Buffer.concat([Buffer.from(head), Buffer.alloc(Math.max(0, size - head.length), 0x20)]).subarray(0, size) });

/** Gives the first upload's input a file whose browser type is exactly `type` (a browser may know no type for .docx). */
export async function giveTyped(page: Page, name: string, type: string, size: number): Promise<void> {
  await fileInput(page).evaluate((el, f) => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(f.size)], f.name, { type: f.type }));
    (el as HTMLInputElement).files = dt.files;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, { name, type, size });
}
/** Presses Replace and gives the file: Replace may open the file chooser at once, or show the upload control first. */
export async function replaceWith(page: Page, file: Upload): Promise<void> {
  let chooser: FileChooser | null = null;
  const seen = (c: FileChooser) => { chooser = c; };
  page.on('filechooser', seen);
  await cvButton(page, CW.replace).click();
  await expect.poll(async () => chooser !== null || (await chooseLabel(page).count()) > 0, { message: 'Replace lets a person choose a file' }).toBe(true);
  if (!chooser) { await chooseLabel(page).click(); await expect.poll(() => chooser !== null).toBe(true); }
  page.off('filechooser', seen);
  await (chooser as unknown as FileChooser).setFiles(file);
}

/**
 * Every piece of text in an element that a person sees or a screen reader reads: the text of each element that holds text itself, and the
 * names given by attributes.
 */
export const wordsIn = (scope: Locator): Promise<string[]> => scope.evaluateAll((roots) => {
  const out = new Set<string>();
  const add = (s: string | null) => { const t = (s ?? '').replace(/\s+/g, ' ').trim(); if (t) out.add(t); };
  for (const root of roots) for (const el of [root, ...root.querySelectorAll('*')]) {
    if (el.closest('[hidden]')) continue;
    if ([...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').trim())) add([...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(''));
    for (const a of ['aria-label', 'title', 'alt', 'placeholder', 'aria-description']) add(el.getAttribute(a));
  }
  return [...out];
});
