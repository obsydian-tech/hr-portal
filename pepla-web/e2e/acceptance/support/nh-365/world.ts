import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO } from '../infra-harness';

/**
 * NH-365: the builder (lambda/shared/people-items.mjs), the mapping (lambda/shared/people-events.mjs) and the stream handler
 * (lambda/peopleChangeStream) as the tests use them, with fixed companies, people and secret values. The handler runs in a fresh
 * Node process per call against ./fake-aws (copied from rec-16; EventBridge can refuse a chosen entry). Nothing reaches AWS or any AI.
 */
export { REPO };
export const ITEMS_FILE = join(REPO, 'lambda', 'shared', 'people-items.mjs');
export const EVENTS_FILE = join(REPO, 'lambda', 'shared', 'people-events.mjs');
export const HANDLER_DIR = join(REPO, 'lambda', 'peopleChangeStream');
export const TABLE = 'naleko-people-dev-core-people';
export const BUS = 'naleko-onboarding';

export const A = 'ten_aaaaaaaaaaaaaaaaaaaaaaaaaa';
export const B = 'ten_bbbbbbbbbbbbbbbbbbbbbbbbbb';
export const NOW = '2026-12-11T08:00:00.000Z';
export const TODAY = '2026-12-11';

/** Planted values that may never reach an event, a log line, a history line or an index (AC-11, AC-6). */
export const SECRET = {
  firstName: 'Nomvula', lastName: 'Zwane-Secretname', preferred: 'Vuvu', workEmail: 'nomvula.work@mokoena.example',
  personalEmail: 'vuvu.private@gmail.example', phone: '082 555 0199', address: '14 Jacaranda Lane, Soweto', emergency: 'Thabo Zwane 083 444 0100',
  dob: '1990-04-17', idCt: 'SURDVElQSEVSVEVYVElE', idLast4: '0871', taxCt: 'VEFYQ0lQSEVSVEVYVA==', taxLast4: '4412', bankCt: 'QkFOS0NJUEhFUlRFWFQ=', bankLast4: '9934',
  bankHash: 'f3a1c0ffee0ddba11f3a1c0ffee0ddba11f3a1c0ffee0ddba11f3a1c0ffee0dd', salaryCt: 'U0FMQVJZQ0lQSEVSVEVYVA==', reqCt: 'TkVXQkFOS0NJUEhFUg==', reqLast4: '7781',
  reason: 'Moved to Capitec after a fraud scare', batsi: 'Batsi says the account looks new', note: 'candidate scored 4 of 5',
};
export const PLANTED = Object.values(SECRET);

export type Who = { tenant_id: string; person_id: string; origin: string; changed_by: string; changed_at: string };
export const who = (tenant_id: string, person_id: string, origin = 'app', changed_by = 'sub-hr-1', changed_at = NOW): Who => ({ tenant_id, person_id, origin, changed_by, changed_at });

/** Profile input with every personal field filled with planted values. */
export function profileInput(extra: Record<string, unknown> = {}) {
  return {
    first_name: SECRET.firstName, last_name: SECRET.lastName, preferred_name: SECRET.preferred, status: 'NEW', start_date: '2027-01-04',
    work_email: SECRET.workEmail, phone: SECRET.phone, personal_email: SECRET.personalEmail, address: SECRET.address,
    emergency_contact: SECRET.emergency, date_of_birth: SECRET.dob, staff_number: 'S-0042', ...extra,
  };
}
export const jobInput = (extra: Record<string, unknown> = {}) => ({ effective_from: '2027-01-04', seq: '1', job_title: 'Baker', department: 'Kitchen', manager_id: 'mgr-7', manager_name: 'Lindiwe Mokoena', location: 'Soweto', work_type: 'permanent', ...extra });
export const empInput = (extra: Record<string, unknown> = {}) => ({ start_date: '2027-01-04', source: 'HR', ...extra });

export type Builder = Record<string, any>;
let items: Builder | undefined;
let mapping: Builder | undefined;
/** The builder module, or a stand-in whose every export throws "not built" when the file does not exist yet. */
export async function builder(): Promise<Builder> {
  if (!items) items = existsSync(ITEMS_FILE) ? await import(pathToFileURL(ITEMS_FILE).href) : missing('lambda/shared/people-items.mjs');
  return items!;
}
export async function events(): Promise<Builder> {
  if (!mapping) mapping = existsSync(EVENTS_FILE) ? await import(pathToFileURL(EVENTS_FILE).href) : missing('lambda/shared/people-events.mjs');
  return mapping!;
}
function missing(file: string): Builder {
  return new Proxy({}, { get: (_t, k) => (typeof k === 'string' && k !== 'then' ? () => { throw new Error(`${file} does not exist yet (NH-365 builds it)`); } : undefined) });
}

// ---------------------------------------------------------------- stream records

const toAttr = (v: unknown): any => v === null ? { NULL: true } : typeof v === 'string' ? { S: v } : typeof v === 'number' ? { N: String(v) } : typeof v === 'boolean' ? { BOOL: v } : Array.isArray(v) ? { L: v.map(toAttr) } : { M: Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, toAttr(x)])) };
export const marshal = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, toAttr(v)]));
let seq = 1000;
/** A DynamoDB stream record as Lambda receives it (NEW_AND_OLD_IMAGES). Images are plain objects; they are marshalled here. */
export function record(eventName: 'INSERT' | 'MODIFY' | 'REMOVE', newImage?: Record<string, unknown>, oldImage?: Record<string, unknown>, id?: string) {
  const n = ++seq;
  const img = newImage ?? oldImage!;
  return {
    eventID: id ?? `evt-${n}`,
    eventName,
    eventSource: 'aws:dynamodb',
    awsRegion: 'af-south-1',
    dynamodb: {
      ApproximateCreationDateTime: 1765440000,
      Keys: { pk: { S: String(img['pk']) }, sk: { S: String(img['sk']) } },
      ...(newImage ? { NewImage: marshal(newImage) } : {}),
      ...(oldImage ? { OldImage: marshal(oldImage) } : {}),
      SequenceNumber: `1${String(n).padStart(20, '0')}`,
      SizeBytes: 300,
      StreamViewType: 'NEW_AND_OLD_IMAGES',
    },
    eventSourceARN: 'arn:aws:dynamodb:af-south-1:000000000000:table/naleko-people-dev-core-people/stream/2026-12-11T00:00:00.000',
  };
}

// ---------------------------------------------------------------- the handler in a fresh process

const FAKE_AWS = join(__dirname, 'fake-aws');
export function handlerFile(): string {
  for (const f of ['index.mjs', 'index.js']) if (existsSync(join(HANDLER_DIR, f))) return join(HANDLER_DIR, f);
  return join(HANDLER_DIR, 'index.mjs');
}
export type HandlerRun = { response?: any; error?: { name?: string; message: string }; calls: any[]; output: string };
/** Calls the handler once with `records` (a fresh, cold process). `world` may set eventsFailAt / eventsThrowAt. */
export function runHandler(records: unknown[], world: Record<string, unknown> = {}, env: Record<string, string> = { EVENT_BUS_NAME: BUS }): HandlerRun {
  const dir = mkdtempSync(join(tmpdir(), 'nh-365-'));
  const worldFile = join(dir, 'world.json');
  writeFileSync(worldFile, JSON.stringify({ tables: {}, secrets: {}, cognito: { users: [] }, postmark: { modes: [] }, ...world }));
  const eventFile = join(dir, 'event.json');
  writeFileSync(eventFile, JSON.stringify({ Records: records }));
  const r = spawnSync(process.execPath, ['--no-warnings', '--require', join(FAKE_AWS, 'cjs-hook.cjs'), '--import', join(FAKE_AWS, 'register.mjs'), join(FAKE_AWS, 'run.mjs'), handlerFile(), eventFile], {
    cwd: dir, encoding: 'utf8', timeout: 30_000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env['PATH'] ?? '', TEN03_WORLD: worldFile, AWS_REGION: 'af-south-1', AWS_ACCESS_KEY_ID: 'nh365-fake', AWS_SECRET_ACCESS_KEY: 'nh365-fake', POWERTOOLS_DEV: 'false', POWERTOOLS_TRACE_ENABLED: 'false', ...env },
  });
  const all = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('@@TEN03@@'));
  if (!line) return { error: { name: 'NoResult', message: all.slice(-2000) }, calls: [], output: all };
  const out = JSON.parse(line.slice('@@TEN03@@'.length));
  // Every log line: what the fakes recorded (console and Powertools) and anything else the process printed.
  const logs = (out.calls ?? []).filter((c: any) => c.service === 'log').map((c: any) => JSON.stringify(c));
  return { response: out.response, error: out.error, calls: out.calls ?? [], output: [...logs, all.replace(line, '')].join('\n') };
}
/** The entries the handler put (and were not refused), in order. */
export const putEntries = (run: HandlerRun) => run.calls.filter((c) => c.service === 'events' && !c.failed);
export const triedEntries = (run: HandlerRun) => run.calls.filter((c) => c.service === 'events');
