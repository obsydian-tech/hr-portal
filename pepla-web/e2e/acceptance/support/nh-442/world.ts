import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { removalWorld, CID, NAMES as DUE_NAMES, NOW as JOB_NOW, tombstonesOf, removalRowsOf } from '../rec-08/world';
import { A, B, BUCKET, K, NAMES, P, PRIVACY, R, STATE, CV_FN, cvRow, cvTables, eventFor, folderOf, logLines, obj, PDF, runEvent, scheduleEvent, ulidOf, type Obj, type RouteName, type Run, type Who, type World } from '../nh-321/world';
import { cvPdf } from './files';

/**
 * NH-442: NH-321's world (support/nh-321/world.ts and its fake AWS, read as they are, never changed) with aimed faults laid over it by
 * ./faults.mjs. Data and plumbing only; the rules live in nh-442.spec.ts. Nothing reaches AWS or any AI. All data is invented.
 */
export type Throw = { service: 's3' | 'dynamodb'; op: string; table?: string; has?: string; nth?: number; name?: string; status?: number };
export type Faults = { throwAt?: Throw[]; refuseDelete?: { has: string; versionId?: string }[]; markers?: string[] };

/** The words inside every made-up AWS error: a candidate's name, id, key, email, phone and a link, so an error written to a log shows. */
export const FAULT_TEXT = `nh442-fault-text Ayanda Zulu ${K.main} recruitment/${A}/candidates/ ayanda.zulu@mail.example +27 82 555 0101 https://nh442.example/x`;
export const FAULT_NAME = 'Nh442InternalError';

const withFaults = (world: World, f: Faults): World =>
  ({ ...world, nh442: { refuseDelete: f.refuseDelete ?? [], markers: f.markers ?? [], throwAt: (f.throwAt ?? []).map((t) => ({ name: FAULT_NAME, message: FAULT_TEXT, status: 500, ...t })) } }) as World;
const ENV = { NODE_OPTIONS: `--import ${pathToFileURL(join(__dirname, 'faults.mjs')).href}` };

/** One call of candidateCv with faults. */
export const call = (who: Who, route: RouteName, id: string, body: unknown, world: World, faults: Faults = {}): Run =>
  runEvent(CV_FN, eventFor(who, { ...R[route], id, ...(body === undefined ? {} : { body }) }), withFaults({ s3Iam: 'cv', ...world }, faults), ENV);

/** The CV tables plus `rows`, and the bucket holding `objects`. */
export function world(objects: Obj[] = [], rows: any[] = [], extra: World = {}): World {
  const tables = cvTables();
  tables[STATE]!.push(...rows);
  return { tables, s3: { [BUCKET]: objects }, ...extra };
}
export const after = (r: Run, extra: World = {}): World => ({ tables: r.tables, s3: r.s3 as any, ...extra });

// ---------------------------------------------------------------- the removal job

export const DUE = CID.due;
export const NEXT_DAY = '2026-11-16T01:00:00.000Z';
/** A file put in the due candidate's folder while the job runs. */
export const late = (n: number, versionId = `v-late-${n}`): Obj => obj(`${folderOf(A, DUE)}cv/${ulidOf(n)}`, versionId, cvPdf());

/**
 * REC-08's removal world with a CV, an older version and an unsaved upload in the due candidate's folder (three versions), objects that must
 * stay, and `arriving`: files that land after the first sweep (at the first delete of one of the candidate's rows). The candidate due
 * tomorrow is left out, so the next day's run has nobody new to remove.
 */
export function removal(arriving: Obj[], extra: World = {}) {
  const w = removalWorld();
  const f = folderOf(A, DUE);
  const mine = [obj(`${f}cv/${ulidOf(50)}`, 'v-cv-1', cvPdf()), obj(`${f}cv/${ulidOf(50)}`, 'v-cv-2', cvPdf()), obj(`${f}cv/${ulidOf(51)}`, 'v-unsaved', cvPdf())];
  const stay = [
    obj(`recruitment/${A}/candidates/${DUE}X/cv/${ulidOf(52)}`, 'v-sibling', cvPdf()), obj(`${folderOf(A, CID.notDue)}cv/${ulidOf(53)}`, 'v-notdue', cvPdf()),
    obj(`${folderOf(B, CID.bKeep)}cv/${ulidOf(54)}`, 'v-bkeep', cvPdf()), obj(`${folderOf(B, DUE)}cv/${ulidOf(55)}`, 'v-b-same-id', cvPdf()),
  ];
  w.tables[STATE] = w.tables[STATE]!.filter((r) => r['PK']?.['S'] !== `CANDIDATE#${CID.tomorrow}`);
  w.tables[STATE]!.push(cvRow(A, DUE, mine[1]!.Key, 'v-cv-2', { type: PDF }));
  w.s3[BUCKET]!.push(...(mine as any), ...(stay as any));
  const onCall = [{ match: { service: 'dynamodb', op: 'DeleteItem', has: `"S":"CANDIDATE#${DUE}"` }, add: arriving.map((o) => ({ bucket: BUCKET, ...o })) }];
  return { w: { tables: w.tables, s3: w.s3 as any, now: JOB_NOW, onCall, ...extra } as World, mine, stay };
}
export const runJob = (w: World, faults: Faults = {}, now = JOB_NOW): Run => runEvent(PRIVACY, scheduleEvent(now), withFaults({ ...w, now }, faults), ENV);
export const removeNow = (w: World, faults: Faults = {}): Run =>
  runEvent(PRIVACY, eventFor('r1', { method: 'POST', route: '/v1/candidates/{id}/remove-now', id: DUE, body: { confirm_candidate_id: DUE } }), withFaults(w, faults), ENV);
export const removalLog = (r: Run) => removalRowsOf(r.tables, A);
export const tombstones = (r: Run) => tombstonesOf(r.tables, A);

// ---------------------------------------------------------------- the log

/** What no log line may ever hold: anything that names a person, a file or a place, and the text of an error. */
const PERSONAL = [
  FAULT_TEXT, 'nh442-fault-text', 'recruitment/', 'https://', '01JF0000', '.pdf', '.docx', '@', '+27', '082 555', '82 555', 'v-late', 'v-bad', 'v-cv', 'v-keep',
  ...Object.keys(NAMES), ...Object.values(NAMES).flatMap((n) => n.split(' ')), DUE, ...DUE_NAMES[DUE]!.split(' '),
  ...Object.values(P).flatMap((p) => [p.last, p.email, p.sub, p.userId]),
];
/** The log lines that hold something they must not. */
export const leaks = (r: Run) => logLines(r).filter((l) => PERSONAL.some((x) => l.includes(x)));
/** Every JSON line candidateCv logged. */
export function outcomes(r: Run): Record<string, unknown>[] {
  return logLines(r).flatMap((l) => { try { const v = JSON.parse(l); return v && typeof v === 'object' ? [v] : []; } catch { return []; } });
}
export const outcomesNamed = (r: Run, message: string) => outcomes(r).filter((o) => o['message'] === message);
