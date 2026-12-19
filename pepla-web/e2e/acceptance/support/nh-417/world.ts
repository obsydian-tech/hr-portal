import { A, B, TABLE, av, bankVerification, document, employee, idVerification, runScript, type Out, type Row, type Tables } from '../nh-366/world';
import { DEV_ACCOUNT, V, ACC, oldStores as oldStores386, check, mismatchLines, only, setProfile, setSecure, heldOf, type Held } from '../nh-386/world';

/**
 * NH-417: the two-stores check (`copy-employees-to-record.mjs --check`) leaves a compared field out only when the person has a history
 * line (kind HIST, this company, `field` exactly that field's name). Built on NH-386's stand-in (support/nh-386/world.ts, imported, not
 * changed): its 31 people plus four more (Q), copied once with the real script (--apply); each case is cut out of that world (only the
 * named people's rows in every table), then its core-people items are changed as the case needs.
 */
export { A, B, TABLE, DEV_ACCOUNT, V, ACC, check, mismatchLines, only, setProfile, setSecure, heldOf, av };
export type { Held, Out, Tables };

const sts = { Account: DEV_ACCOUNT, Arn: `arn:aws:sts::${DEV_ACCOUNT}:assumed-role/nh417/nh417` };
const id = (n: string) => `0190f0e0-4170-4417-8000-${n.padStart(12, '0')}`;
/** Four people in company A that each hold an ID number and a bank value in SECURE (approved ID document and approved bank letter). */
export const Q = { one: id('q1'), two: id('q2'), three: id('q3'), four: id('q4') };

const T = '2026-11-22T08:00:00.000Z';
export function oldStores(): Tables {
  const t = oldStores386();
  for (const [n, eid] of Object.entries(Q)) {
    t['employees']!.push(employee(eid, { stage: 'VERIFIED', planned_start_date: '2024-03-01', email: `q.${n}@nh417.example`, first_name: `Quinn${n}`, last_name: 'Planted417' }));
    t['documents']!.push(document(eid, `nh417-${n}-id`, 'NATIONAL_ID', { hr_reviewed_at: T }), document(eid, `nh417-${n}-b`, 'BANK_CONFIRMATION', { hr_reviewed_at: T }));
    t['document-verification']!.push(idVerification(eid, `nh417-${n}-id`, V.doc1.ct, V.doc1.last4), bankVerification(eid, `nh417-${n}-b`, ACC.one));
  }
  return t;
}

let seeded: Out | undefined;
/** The world after one real copy (--apply), shared by every test. */
export function copied(): Out {
  seeded ??= runScript(['--env', 'dev', '--apply'], { tables: oldStores(), sts });
  return seeded;
}

const pkOf = (eid: string, tenant = A) => `TENANT#${tenant}#PERSON#${eid}`;
let n = 0;
/**
 * A core-people item with a field name, as the Lambdas write a history line: sk HIST#<time>#<id>, kind HIST, the person's company,
 * `field`, who changed it. `over` changes any attribute (another company, another kind, another origin).
 */
export function histItem(eid: string, field: string, over: Record<string, any> = {}): Row {
  n += 1;
  const hid = `h-417-${n}`;
  const at = '2026-12-01T08:00:00.000Z';
  const secure = field === 'id_number' || field === 'bank_account';
  return av({ pk: pkOf(eid), sk: `HIST#${at}#${hid}`, kind: 'HIST', tenant_id: A, person_id: eid, hist_id: hid, field, origin: 'hr', changed_by: 'HRA001', changed_at: at, ...(secure ? { changed: true } : { old: 'before', new: 'after' }), ...over });
}
/** Adds history lines (one per field name) to a person; each may be changed with `over`. */
export function withHist(t: Tables, eid: string, fields: string[], over: Record<string, any> = {}): Tables {
  for (const f of fields) t[TABLE]!.push(histItem(eid, f, over));
  return t;
}
/** Only the named people (every table). */
export function people(t: Tables, eids: string[]): Tables {
  const parts = eids.map((e) => only(t, e));
  const out: Tables = {};
  for (const name of Object.keys(t)) out[name] = parts.flatMap((p) => p[name] ?? []);
  return out;
}
/** One person of the copied world, plus any edits. */
export const caseOf = (eid: string): Tables => only(copied().tables, eid);
/** The SECURE value the copy wrote, for planting a wrong last four of the same value. */
export const heldCt = (eid: string, field: 'id_number' | 'bank_account') => heldOf(copied().tables, eid)[field]?.ct ?? V.planted.ct;
