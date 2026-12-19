import { A, B, TABLE, av, bankVerification, document, employee, idVerification, runScript, verification, type Out, type Row, type Tables } from '../nh-366/world';

/**
 * NH-386: the two-stores check (`copy-employees-to-record.mjs --check`) for people whose held SECURE value is a value the case has had,
 * not the latest one. Built on NH-366's stand-in (support/nh-366/world.ts and its fake AWS, imported, not changed): one world of
 * people in company A, copied once with the real script (--apply), then each case is cut out of it (only that person's rows in every
 * table) and its core-people items are changed as the case needs, so every --check run judges one person.
 */
export { A, B, TABLE };
export const DEV_ACCOUNT = '424556617428';
const sts = { Account: DEV_ACCOUNT, Arn: `arn:aws:sts::${DEV_ACCOUNT}:assumed-role/nh386/nh386` };

/** Planted ciphertexts (base64) and last fours. None may reach any output (AC-8). */
export const V = {
  row: { ct: 'TkgzODZST1dDSVBIRVIwMDE=', last4: '0871' },
  doc1: { ct: 'TkgzODZET0MxQ0lQSEVSMDI=', last4: '5544' },
  doc2: { ct: 'TkgzODZET0MyQ0lQSEVSMDM=', last4: '1122' },
  planted: { ct: 'TkgzODZQTEFOVEVEMDQ=', last4: '7391' },
  otherDoc: { ct: 'TkgzODZPVEhFUkNPTVBBTlk=', last4: '3301' },
  unapproved: { ct: 'TkgzODZVTkFQUFJPVkVE', last4: '3302' },
  otherVer: { ct: 'TkgzODZPVEhFUlZFUg==', last4: '3303' },
  orphan: { ct: 'TkgzODZPUlBIQU5WRVI=', last4: '3305' },
  inBank: { ct: 'TkgzODZJTkJBTktMRVRURVI=', last4: '3306' },
  sameDocId: { ct: 'TkgzODZTQU1FRE9DSUQ=', last4: '3313' },
  otherType: { ct: 'TkgzODZPVEhFUlRZUEU=', last4: '3307' },
};
/** Bank account numbers (plain: never in any output) and their last fours. */
export const ACC = { one: '62123459786', two: '62987652143', unapproved: '62555553308', other: '62444443309', spaced: '  62111116677  ', letters: '6211111ABCD', orphan: '62777773310', otherCoDoc: '62666663311', notReviewed: '62888883312' };
export const L4 = { one: '9786', two: '2143', unapproved: '3308', other: '3309', spaced: '6677', orphan: '3310', otherCoDoc: '3311', notReviewed: '3312' };
/** Every planted value that may never be printed. */
/** '7777' is the planted bank last four that matches no letter. */
export const NEVER_PRINTED = [...Object.values(V).flatMap((v) => [v.ct, v.last4]), ...Object.values(ACC).map((a) => a.trim()), ...Object.values(L4), '7777'];

const id = (n: string) => `0190f0e0-3860-4386-8000-${n.padStart(12, '0')}`;
/** One person per case (company A unless said). */
export const P = {
  appLater: id('c1'), copyFirst: id('c2'), twoIds: id('c3'), faults: id('c4'), olderUsable: id('c5'), noCandidate: id('c6'), noCandidateBank: id('c7'),
  twoLetters: id('c8'), noLetter: id('c9'),
  otherCoDoc: id('d1'), unapprovedDoc: id('d2'), manualReviewDoc: id('d3'), otherCoVer: id('d4'), unusableRow: id('d5'), orphanVer: id('d6'), idInBankLetter: id('d7'), otherType: id('d8'),
  bankUnapproved: id('d9'), bankOtherCoVer: id('da'), bankOrphan: id('db'), noVerifId: id('dc'), bankOtherCoDoc: id('dd'), bankNotReviewed: id('de'), sameDocId: id('df'),
  badLast4App: id('e1'), spacedCt: id('e2'), spacedLast4: id('e3'), spacedAccount: id('e4'), lettersAccount: id('e5'),
  diverged: id('f1'), self: id('f2'),
};

const T1 = '2026-11-22T08:00:00.000Z';
const T2 = '2026-11-25T08:00:00.000Z';
const ROW_ID = { id_number_encrypted: V.row.ct, id_number_last4: V.row.last4 };
const people = (): { eid: string; row?: Record<string, any>; docs?: Row[]; vers?: Row[] }[] => [
  // AC-1: created in the app with an ID number (the row), ID document approved later with a different ciphertext and last four.
  { eid: P.appLater, row: ROW_ID, docs: [document(P.appLater, 'nh386-c1-id', 'NATIONAL_ID')], vers: [idVerification(P.appLater, 'nh386-c1-id', V.doc1.ct, V.doc1.last4)] },
  // AC-2: copy first (the document's value), the row holds another.
  { eid: P.copyFirst, row: ROW_ID, docs: [document(P.copyFirst, 'nh386-c2-id', 'NATIONAL_ID')], vers: [idVerification(P.copyFirst, 'nh386-c2-id', V.doc1.ct, V.doc1.last4)] },
  // AC-3: two approved ID documents, no row number.
  { eid: P.twoIds, docs: [document(P.twoIds, 'nh386-c3-id1', 'NATIONAL_ID', { hr_reviewed_at: T1 }), document(P.twoIds, 'nh386-c3-id2', 'NATIONAL_ID', { hr_reviewed_at: T2 })],
    vers: [idVerification(P.twoIds, 'nh386-c3-id1', V.doc1.ct, V.doc1.last4), idVerification(P.twoIds, 'nh386-c3-id2', V.doc2.ct, V.doc2.last4)] },
  // AC-4: a row and an approved document (two candidates) for the planted faults.
  { eid: P.faults, row: ROW_ID, docs: [document(P.faults, 'nh386-c4-id', 'NATIONAL_ID')], vers: [idVerification(P.faults, 'nh386-c4-id', V.doc1.ct, V.doc1.last4)] },
  // AC-4b: newest approved ID document unusable, an older one usable, no row number; the same for bank letters.
  { eid: P.olderUsable,
    docs: [document(P.olderUsable, 'nh386-c5-id1', 'NATIONAL_ID', { hr_reviewed_at: T1 }), document(P.olderUsable, 'nh386-c5-id2', 'NATIONAL_ID', { hr_reviewed_at: T2 }),
      document(P.olderUsable, 'nh386-c5-b1', 'BANK_CONFIRMATION', { hr_reviewed_at: T1 }), document(P.olderUsable, 'nh386-c5-b2', 'BANK_CONFIRMATION', { hr_reviewed_at: T2 })],
    vers: [idVerification(P.olderUsable, 'nh386-c5-id1', V.doc1.ct, V.doc1.last4), idVerification(P.olderUsable, 'nh386-c5-id2', 'KMS_UNAVAILABLE', V.doc2.last4),
      bankVerification(P.olderUsable, 'nh386-c5-b1', ACC.one), bankVerification(P.olderUsable, 'nh386-c5-b2', 'NOT_FOUND')] },
  // AC-4c: no usable ID candidate (row KMS_UNAVAILABLE, the document's value not base64) and no usable bank letter.
  { eid: P.noCandidate, row: { id_number_encrypted: 'KMS_UNAVAILABLE', id_number_last4: V.row.last4 },
    docs: [document(P.noCandidate, 'nh386-c6-id', 'NATIONAL_ID'), document(P.noCandidate, 'nh386-c6-b', 'BANK_CONFIRMATION')],
    vers: [idVerification(P.noCandidate, 'nh386-c6-id', 'not base64 !!', V.doc1.last4), bankVerification(P.noCandidate, 'nh386-c6-b', 'NOT_FOUND')] },
  // AC-4c: nothing at all (no row number, no documents).
  { eid: P.noCandidateBank },
  // AC-5: two approved bank letters with different last fours.
  { eid: P.twoLetters, docs: [document(P.twoLetters, 'nh386-c8-b1', 'BANK_CONFIRMATION', { hr_reviewed_at: T1 }), document(P.twoLetters, 'nh386-c8-b2', 'BANK_CONFIRMATION', { hr_reviewed_at: T2 })],
    vers: [bankVerification(P.twoLetters, 'nh386-c8-b1', ACC.one), bankVerification(P.twoLetters, 'nh386-c8-b2', ACC.two)] },
  // AC-5: no letter at all.
  { eid: P.noLetter, row: ROW_ID },
  // AC-6: each also holds a usable candidate (the row) that the planted held value does not equal.
  { eid: P.otherCoDoc, row: ROW_ID, docs: [document(P.otherCoDoc, 'nh386-d1-id', 'NATIONAL_ID', { tenant_id: B })], vers: [idVerification(P.otherCoDoc, 'nh386-d1-id', V.otherDoc.ct, V.otherDoc.last4)] },
  { eid: P.unapprovedDoc, row: ROW_ID, docs: [document(P.unapprovedDoc, 'nh386-d2-id', 'NATIONAL_ID', { hr_reviewed_at: undefined })], vers: [idVerification(P.unapprovedDoc, 'nh386-d2-id', V.unapproved.ct, V.unapproved.last4)] },
  { eid: P.manualReviewDoc, row: ROW_ID, docs: [document(P.manualReviewDoc, 'nh386-d3-id', 'NATIONAL_ID', { ocr_status: 'MANUAL_REVIEW' })], vers: [idVerification(P.manualReviewDoc, 'nh386-d3-id', V.unapproved.ct, V.unapproved.last4)] },
  { eid: P.otherCoVer, row: ROW_ID, docs: [document(P.otherCoVer, 'nh386-d4-id', 'NATIONAL_ID')], vers: [idVerification(P.otherCoVer, 'nh386-d4-id', V.otherVer.ct, V.otherVer.last4, { tenant_id: B })] },
  // an unusable row value (not base64) next to a usable approved document
  { eid: P.unusableRow, row: { id_number_encrypted: 'not base64 !!', id_number_last4: V.row.last4 }, docs: [document(P.unusableRow, 'nh386-d5-id', 'NATIONAL_ID')], vers: [idVerification(P.unusableRow, 'nh386-d5-id', V.doc1.ct, V.doc1.last4)] },
  // a verification of this person that no approved document names
  { eid: P.orphanVer, row: ROW_ID, vers: [idVerification(P.orphanVer, 'nh386-d6-none', V.orphan.ct, V.orphan.last4)] },
  // an approved bank letter whose verification also holds an ID number
  { eid: P.idInBankLetter, row: ROW_ID, docs: [document(P.idInBankLetter, 'nh386-d7-b', 'BANK_CONFIRMATION')], vers: [bankVerification(P.idInBankLetter, 'nh386-d7-b', ACC.one, { idNumber_encrypted: V.inBank.ct, idNumber_last4: V.inBank.last4 })] },
  // an approved document of another type whose verification holds an ID number
  { eid: P.otherType, row: ROW_ID, docs: [document(P.otherType, 'nh386-d8-x', 'PROOF_OF_ADDRESS')], vers: [verification(P.otherType, 'nh386-d8-x', 'PROOF_OF_ADDRESS', { idNumber_encrypted: V.otherType.ct, idNumber_last4: V.otherType.last4 })] },
  // bank: an approved letter (the usable candidate) and a not-approved one / another company's verification / an orphan verification
  { eid: P.bankUnapproved, docs: [document(P.bankUnapproved, 'nh386-d9-b1', 'BANK_CONFIRMATION'), document(P.bankUnapproved, 'nh386-d9-b2', 'BANK_CONFIRMATION', { ocr_status: 'FAILED' })],
    vers: [bankVerification(P.bankUnapproved, 'nh386-d9-b1', ACC.one), bankVerification(P.bankUnapproved, 'nh386-d9-b2', ACC.unapproved)] },
  { eid: P.bankOtherCoVer, docs: [document(P.bankOtherCoVer, 'nh386-da-b1', 'BANK_CONFIRMATION', { hr_reviewed_at: T1 }), document(P.bankOtherCoVer, 'nh386-da-b2', 'BANK_CONFIRMATION', { hr_reviewed_at: T2 })],
    vers: [bankVerification(P.bankOtherCoVer, 'nh386-da-b1', ACC.one), bankVerification(P.bankOtherCoVer, 'nh386-da-b2', ACC.other, { tenant_id: B })] },
  { eid: P.bankOrphan, docs: [document(P.bankOrphan, 'nh386-db-b1', 'BANK_CONFIRMATION')], vers: [bankVerification(P.bankOrphan, 'nh386-db-b1', ACC.one), bankVerification(P.bankOrphan, 'nh386-db-none', ACC.orphan)] },
  // an approved ID document that names no verification, next to a verification of the same document id that is not named
  { eid: P.noVerifId, row: ROW_ID, docs: [document(P.noVerifId, 'nh386-dc-id', 'NATIONAL_ID', { verification_id: undefined })], vers: [idVerification(P.noVerifId, 'nh386-dc-id', V.orphan.ct, V.orphan.last4)] },
  // lock check M-2: a letter document of company B (its verification company A's, usable), next to an approved letter of A
  { eid: P.bankOtherCoDoc, docs: [document(P.bankOtherCoDoc, 'nh386-dd-b1', 'BANK_CONFIRMATION', { hr_reviewed_at: T1 }), document(P.bankOtherCoDoc, 'nh386-dd-b2', 'BANK_CONFIRMATION', { hr_reviewed_at: T2, tenant_id: B })],
    vers: [bankVerification(P.bankOtherCoDoc, 'nh386-dd-b1', ACC.one), bankVerification(P.bankOtherCoDoc, 'nh386-dd-b2', ACC.otherCoDoc)] },
  // lock check M-2: a letter with status PASSED that HR never reviewed (no hr_reviewed_at), next to an approved letter
  { eid: P.bankNotReviewed, docs: [document(P.bankNotReviewed, 'nh386-de-b1', 'BANK_CONFIRMATION', { hr_reviewed_at: T1 }), document(P.bankNotReviewed, 'nh386-de-b2', 'BANK_CONFIRMATION', { hr_reviewed_at: undefined })],
    vers: [bankVerification(P.bankNotReviewed, 'nh386-de-b1', ACC.one), bankVerification(P.bankNotReviewed, 'nh386-de-b2', ACC.notReviewed)] },
  // lock check M-3: an approved ID document names its verification; a second verification of the same document id (another verificationId) is not named
  { eid: P.sameDocId, row: ROW_ID, docs: [document(P.sameDocId, 'nh386-df-id', 'NATIONAL_ID')],
    // the unnamed one is listed and keyed first ('ver-nh386-df-a-other' sorts before 'ver-nh386-df-id'), so a look-up by document id finds it
    vers: [idVerification(P.sameDocId, 'nh386-df-id', V.sameDocId.ct, V.sameDocId.last4, { verificationId: 'ver-nh386-df-a-other' }), idVerification(P.sameDocId, 'nh386-df-id', V.doc1.ct, V.doc1.last4)] },
  // AC-6b: created in the app with a bad last four (the app held the ID without one), an ID document approved later.
  { eid: P.badLast4App, row: { id_number_encrypted: V.row.ct, id_number_last4: 'AB12' }, docs: [document(P.badLast4App, 'nh386-e1-id', 'NATIONAL_ID')], vers: [idVerification(P.badLast4App, 'nh386-e1-id', V.doc1.ct, V.doc1.last4)] },
  // AC-6b: an older approved document whose ciphertext has spaces around it, a newer one.
  { eid: P.spacedCt, docs: [document(P.spacedCt, 'nh386-e2-id1', 'NATIONAL_ID', { hr_reviewed_at: T1 }), document(P.spacedCt, 'nh386-e2-id2', 'NATIONAL_ID', { hr_reviewed_at: T2 })],
    vers: [idVerification(P.spacedCt, 'nh386-e2-id1', `  ${V.doc1.ct}  `, V.doc1.last4), idVerification(P.spacedCt, 'nh386-e2-id2', V.doc2.ct, V.doc2.last4)] },
  // AC-6b: an older approved document whose last four has a space in it (so it has no last four), a newer one.
  { eid: P.spacedLast4, docs: [document(P.spacedLast4, 'nh386-e3-id1', 'NATIONAL_ID', { hr_reviewed_at: T1 }), document(P.spacedLast4, 'nh386-e3-id2', 'NATIONAL_ID', { hr_reviewed_at: T2 })],
    vers: [idVerification(P.spacedLast4, 'nh386-e3-id1', V.doc1.ct, ` ${V.doc1.last4}`), idVerification(P.spacedLast4, 'nh386-e3-id2', V.doc2.ct, V.doc2.last4)] },
  // AC-6b: bank: an older letter whose number has spaces around it, a newer one.
  { eid: P.spacedAccount, docs: [document(P.spacedAccount, 'nh386-e4-b1', 'BANK_CONFIRMATION', { hr_reviewed_at: T1 }), document(P.spacedAccount, 'nh386-e4-b2', 'BANK_CONFIRMATION', { hr_reviewed_at: T2 })],
    vers: [bankVerification(P.spacedAccount, 'nh386-e4-b1', ACC.spaced), bankVerification(P.spacedAccount, 'nh386-e4-b2', ACC.two)] },
  // AC-6b: bank: an older letter whose number does not end in four digits (no last four), a newer one.
  { eid: P.lettersAccount, docs: [document(P.lettersAccount, 'nh386-e5-b1', 'BANK_CONFIRMATION', { hr_reviewed_at: T1 }), document(P.lettersAccount, 'nh386-e5-b2', 'BANK_CONFIRMATION', { hr_reviewed_at: T2 })],
    vers: [bankVerification(P.lettersAccount, 'nh386-e5-b1', ACC.letters), bankVerification(P.lettersAccount, 'nh386-e5-b2', ACC.two)] },
  // AC-7: a person HR changed and a person who changed their own record.
  { eid: P.diverged, row: ROW_ID, docs: [document(P.diverged, 'nh386-f1-id', 'NATIONAL_ID')], vers: [idVerification(P.diverged, 'nh386-f1-id', V.doc1.ct, V.doc1.last4)] },
  { eid: P.self, row: ROW_ID, docs: [document(P.self, 'nh386-f2-id', 'NATIONAL_ID')], vers: [idVerification(P.self, 'nh386-f2-id', V.doc1.ct, V.doc1.last4)] },
];

/** The old stores of every case (company A people, stage VERIFIED, start long ago). */
export function oldStores(): Tables {
  const t: Tables = { employees: [], documents: [], 'document-verification': [], [TABLE]: [], 'naleko-people-prod-core-people': [] };
  for (const p of people()) {
    t['employees']!.push(employee(p.eid, { stage: 'VERIFIED', planned_start_date: '2024-03-01', email: `p.${p.eid.slice(-2)}@nh386.example`, ...(p.row ?? {}) }));
    t['documents']!.push(...(p.docs ?? []));
    t['document-verification']!.push(...(p.vers ?? []));
  }
  return t;
}

let seeded: Out | undefined;
/** The world after one real copy (--apply), shared by every test (fresh process, fixed world, so the same each time). */
export function copied(): Out {
  seeded ??= runScript(['--env', 'dev', '--apply'], { tables: oldStores(), sts });
  return seeded;
}

const pkOf = (eid: string, tenant = A) => `TENANT#${tenant}#PERSON#${eid}`;
/** Only one person's rows, in every table (so a --check run judges that person alone). */
export function only(t: Tables, eid: string): Tables {
  const out: Tables = {};
  for (const [name, rows] of Object.entries(t)) {
    out[name] = structuredClone(rows.filter((r) => {
      if (name === 'employees' || name === 'documents') return r['employee_id']?.S === eid;
      if (name === 'document-verification') return r['employeeId']?.S === eid;
      if (name.endsWith('-core-people')) return String(r['pk']?.S ?? '').endsWith(`#PERSON#${eid}`);
      return true;
    }));
  }
  return out;
}
export type Held = { ct?: string; last4?: string } | null;
/** Sets (or, with null, removes) a SECURE field of a person; makes the SECURE item when there is none. */
export function setSecure(t: Tables, eid: string, fields: { id_number?: Held; bank_account?: Held }): Tables {
  const rows = t[TABLE]!;
  let sec = rows.find((r) => r['pk']?.S === pkOf(eid) && r['sk']?.S === 'SECURE');
  if (!sec) {
    sec = av({ pk: pkOf(eid), sk: 'SECURE', kind: 'SECURE', tenant_id: A, person_id: eid, origin: 'app', changed_by: 'HRA001', changed_at: '2026-12-01T08:00:00.000Z' });
    rows.push(sec);
  }
  for (const [k, v] of Object.entries(fields)) {
    if (v === null) delete sec[k];
    else if (v !== undefined) sec[k] = av({ x: Object.fromEntries(Object.entries(v).filter(([, y]) => y !== undefined)) })['x']!;
  }
  return t;
}
/** Changes attributes of a person's PROFILE item. */
export function setProfile(t: Tables, eid: string, attrs: Record<string, any>): Tables {
  t[TABLE] = t[TABLE]!.map((r) => (r['pk']?.S === pkOf(eid) && r['sk']?.S === 'PROFILE' ? { ...r, ...av(attrs) } : r));
  return t;
}
/** The SECURE item of a person as the copy wrote it (plain). */
export function heldOf(t: Tables, eid: string): { id_number?: { ct: string; last4?: string }; bank_account?: { ct: string; last4?: string } } {
  const r = t[TABLE]!.find((x) => x['pk']?.S === pkOf(eid) && x['sk']?.S === 'SECURE');
  const m = (v: any) => (v?.M ? Object.fromEntries(Object.entries(v.M).map(([k, y]: [string, any]) => [k, y.S])) : undefined);
  return { id_number: m(r?.['id_number']) as any, bank_account: m(r?.['bank_account']) as any };
}
/** One --check run on a world. */
export const check = (t: Tables): Out => runScript(['--env', 'dev', '--check'], { tables: t, sts });
/** Lines that name a mismatch of this person and field. */
export const mismatchLines = (o: Out, eid: string, field: string) => o.stdout.split('\n').filter((l) => /^mismatch /.test(l) && l.includes(eid) && l.includes(field));
