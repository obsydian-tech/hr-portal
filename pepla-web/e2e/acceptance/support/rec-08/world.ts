import {
  A, B, C_OFF, BUCKET, EVENTS, REMOVALS, STATE, WHO, av, baseTables, cand, candidate, offerIdOf, rowsOf, setting,
  type Row, type S3World, type Tables,
} from './harness';

/**
 * REC-08: the removal fixture (AC-3, AC-4, AC-9). The job runs at 01:00 UTC on NOW; "due" means remove_on on or before that day.
 * remove_on is written here as a day (YYYY-MM-DD), whichever of a day or a full ISO time the builder stores (T7). The boundary is
 * tested both ways (lock check round 1, line 2): A's due candidate is due on NOW's own day, and a second A candidate is due the day
 * after and must stay.
 */
export const NOW = '2026-11-15T01:00:00.000Z';
export const YESTERDAY = '2026-11-14';
export const TODAY = '2026-11-15';
export const TOMORROW = '2026-11-16';
export const NEXT_MONTH = '2026-12-20';

export const CID = {
  due: cand('DUE'), // A, Not hired, due: everything of it goes
  notDue: cand('NOTDUE'), // A, Not hired long ago, but remove_on is next month (the job reads remove_on, not not_hired_at)
  tomorrow: cand('TOMORROW'), // A, Not hired, remove_on the day after NOW: stays (the boundary)
  hired: cand('HIRED'), // A, Hired, with a remove_on in the past left over: the job re-reads the stage
  live: cand('LIVEOFFER'), // A, Not hired, due, but its offer lock holds a live offer
  open: cand('OPEN'), // A, Screening, no remove_on: an ordinary candidate
  bDue: cand('BDUE'), // B, Not hired, due: removed in B's own pass only
  bKeep: cand('BKEEP'), // B, Screening; a stray row in A's index points at it
  offDue: cand('OFFDUE'), // C (Recruitment off), Not hired, due: skipped
};
export const NAMES: Record<string, string> = {
  [CID.due]: 'Ayanda Zulu', [CID.notDue]: 'Sipho Khumalo', [CID.hired]: 'Lerato Dlamini', [CID.live]: 'Nomsa Mahlangu', [CID.open]: 'Thabo Nkosi', [CID.tomorrow]: 'Kagiso Sithole',
  [CID.bDue]: 'Bongi Mokoena', [CID.bKeep]: 'Zanele Radebe', [CID.offDue]: 'Karabo Molefe',
};
export const OFFER = { due: offerIdOf('rec08-due-0001'), dueSibling: offerIdOf('rec08-due-00012'), live: offerIdOf('rec08-live-0001'), bDue: offerIdOf('rec08-bdue-0001') };
export const LINK = { guest: 'a'.repeat(64), replaced: 'b'.repeat(64), token: 'tok-rec08-old-guest-link-0001', otherGuest: 'c'.repeat(64) };
export const IV = { one: 'iv-rec08-due-0001', two: 'iv-rec08-due-0002' };
export const GUEST_EMAIL = 'guest.panel@partner.example';
/** The candidate's email, as CandidateCreated put it in the events table. */
export const emailOf = (id: string) => `${NAMES[id]!.split(' ')[0]}.${NAMES[id]!.split(' ')[1]}`.toLowerCase() + '@mail.example';
export const prefixOf = (tenant: string, offerId: string) => `recruitment/${tenant}/offers/${offerId}/`;
export const EMPLOYEE_DOC = 'employees/3f1a7c52-0001-4d7e-9a11-aaaaaaaa0001/documents/id-copy.pdf';

const notHired = (c: string, removeOn: string | undefined, notHiredAt = '2026-05-14T10:00:00.000Z') => ({
  currentStage: 'NOT_HIRED', stage_before_not_hired: 'INTERVIEW', not_hired_at: notHiredAt, reason_code: 'NOT_RIGHT_SKILLS', decided_by: WHO.r1.userId,
  decided_by_kind: 'PERSON', ...(removeOn ? { remove_on: removeOn } : {}),
});

/** Every row and object of one candidate that the Delete column lists, in company `t`. `full` adds interviews, links, votes and drafts. */
export function candidateRows(id: string, t: string, offerId: string | null, full: boolean): { state: Row[]; events: Row[] } {
  const pk = `CANDIDATE#${id}`;
  const stamp = { tenant_id: t };
  const state: Row[] = [
    av({ PK: pk, SK: 'STAGE#2026-01-12T08:00:00.000Z#ab12cd', candidateId: id, fromStage: 'APPLIED', toStage: 'SCREENING', actor: WHO.r1.userId, recordType: 'STAGE_HISTORY', ...stamp }),
    av({ PK: pk, SK: 'STAGE#2026-05-14T10:00:00.000Z#ef34gh', candidateId: id, fromStage: 'INTERVIEW', toStage: 'NOT_HIRED', actor: WHO.r1.userId, reason_code: 'NOT_RIGHT_SKILLS', recordType: 'STAGE_HISTORY', note: `Spoke to ${NAMES[id]}`, ...stamp }),
    av({ PK: `TENANT#${t}#SNAP`, SK: `CAND#${id}`, candidateId: id, candidateName: NAMES[id]!, GSI1PK: `OWNER#${WHO.r1.userId}#RECRUITER`, GSI1SK: '2026-05-14T10:00:00.000Z', ...stamp }),
  ];
  if (full) {
    state.push(
      av({ PK: pk, SK: `INTERVIEW#${IV.one}`, interviewId: IV.one, candidateId: id, interviewType: 'TECHNICAL', status: 'COMPLETED', panelMemberIds: [WHO.r1.userId], guest_link_hash: LINK.guest, scheduledAt: '2026-04-01T09:00:00.000Z', ...stamp }),
      av({ PK: pk, SK: `INTERVIEW#${IV.two}`, interviewId: IV.two, candidateId: id, interviewType: 'PHONE_SCREEN', status: 'COMPLETED', panelMemberIds: [WHO.r1.userId], removed_guest_link_hash: LINK.replaced, scheduledAt: '2026-03-01T09:00:00.000Z', ...stamp }),
      av({ PK: pk, SK: `VOTE#${WHO.r1.userId}#${IV.one}`, voterId: WHO.r1.userId, candidateId: id, interviewId: IV.one, scores: { technical: 4 }, rating: 'YES', comment: 'Good bread', ...stamp }),
      av({ PK: pk, SK: `VOTED#${IV.one}#${WHO.r1.userId}`, createdAt: '2026-04-01T11:00:00.000Z', ...stamp }),
      av({ PK: pk, SK: 'DRAFT#draft-rec08-0001', GSI1PK: `TENANT#${t}`, GSI1SK: 'DRAFT#2026-04-02T08:00:00.000Z#draft-rec08-0001', draft_id: 'draft-rec08-0001', body: `Hi ${NAMES[id]!.split(' ')[0]}`, ...stamp }),
      av({ PK: pk, SK: 'DRAFTMARK#CHECK_IN', cleared_at: '2026-04-03T08:00:00.000Z', ...stamp }),
      // An old token link: the pointer under the candidate and the token row it names (rule: read before step (e)).
      av({ PK: pk, SK: `SCORING_LINK#${LINK.token}`, token: LINK.token, interviewId: IV.two, guest_email: GUEST_EMAIL, ...stamp }),
      av({ PK: `SCORING_LINK#${LINK.token}`, SK: 'META', token: LINK.token, candidate_id: id, interviewId: IV.two, guest_email: GUEST_EMAIL, ...stamp }),
      // The interview's guest link and the replaced one (hash links).
      av({ PK: `SCORING_LINK#${LINK.guest}`, SK: 'META', token_hash: LINK.guest, interview_id: IV.one, candidate_id: id, guest_email: GUEST_EMAIL, expires_at: '2026-04-15T09:00:00.000Z', ...stamp }),
      av({ PK: `SCORING_LINK#${LINK.replaced}`, SK: 'META', token_hash: LINK.replaced, interview_id: IV.two, candidate_id: id, guest_email: 'old.guest@partner.example', expires_at: '2026-03-01T09:00:00.000Z', ...stamp }),
      // An old-shape offer row under the candidate.
      av({ PK: pk, SK: 'OFFER', candidate_id: id, state: 'DECLINED', salary: 180000, moved_to: offerId ?? 'none', ...stamp }),
    );
  }
  if (offerId) {
    state.push(
      av({
        PK: `OFFER#${offerId}`, SK: 'OFFER', offer_id: offerId, candidate_id: id, candidate_name: NAMES[id]!, role_title: 'Baker', state: 'DECLINED', version: 3, salary: 240000, currency: 'ZAR',
        signed_key: `${prefixOf(t, offerId)}01LETTERAAAAAAAAAAAAAAAAAA`, GSI2PK: `TENANT#${t}#OFFER`, GSI2SK: `2026-04-10T08:00:00.000Z#${offerId}`, created_at: '2026-04-10T08:00:00.000Z',
        drafted_by: WHO.r1.userId, history: [], ...stamp,
      }),
      av({ PK: `TENANT#${t}#OFFER_LIVE#${id}`, SK: 'LOCK', ...stamp }),
    );
  }
  const events: Row[] = [
    av({ PK: pk, SK: `EVENT#2026-01-10T08:00:00.000Z#ev-${id.slice(-8)}-1`, eventType: 'CandidateCreated', GSI1PK: `TENANT#${t}`, GSI1SK: '2026-01-10T08:00:00.000Z', payload: { candidateId: id, email: emailOf(id), tenant_id: t }, ttl: 1830000000 }),
    av({ PK: pk, SK: `EVENT#2026-05-14T10:00:00.000Z#ev-${id.slice(-8)}-2`, eventType: 'CandidateNotHired', GSI1PK: `TENANT#${t}`, GSI1SK: '2026-05-14T10:00:00.000Z', payload: { candidate_id: id, tenant_id: t }, ttl: 1830000000 }),
  ];
  return { state, events };
}

/** The AC-3 world. */
export function removalWorld(): { tables: Tables; s3: S3World } {
  const t = baseTables(6, 12);
  const add = (id: string, c: string, stage: string, extra: Record<string, any>, offerId: string | null, full: boolean) => {
    t[STATE]!.push(candidate(id, NAMES[id]!, c, stage, extra));
    const rows = candidateRows(id, c, offerId, full);
    t[STATE]!.push(...rows.state);
    t[EVENTS]!.push(...rows.events);
  };
  add(CID.due, A, 'NOT_HIRED', notHired(A, TODAY), OFFER.due, true);
  add(CID.tomorrow, A, 'NOT_HIRED', notHired(A, TOMORROW), null, false);
  add(CID.notDue, A, 'NOT_HIRED', notHired(A, NEXT_MONTH, '2024-01-10T10:00:00.000Z'), OFFER.dueSibling, false);
  add(CID.hired, A, 'HIRED', { remove_on: '2026-11-01', employee_id: '3f1a7c52-0001-4d7e-9a11-aaaaaaaa0001' }, null, false);
  add(CID.live, A, 'NOT_HIRED', notHired(A, YESTERDAY), OFFER.live, false);
  add(CID.open, A, 'SCREENING', {}, null, false);
  add(CID.bDue, B, 'NOT_HIRED', notHired(B, YESTERDAY), OFFER.bDue, false);
  add(CID.bKeep, B, 'SCREENING', {}, null, false);
  add(CID.offDue, C_OFF, 'NOT_HIRED', notHired(C_OFF, YESTERDAY), null, false);
  // The live offer: its lock holds the offer id.
  const lock = t[STATE]!.find((r) => r['PK']?.['S'] === `TENANT#${A}#OFFER_LIVE#${CID.live}`)!;
  lock['live_offer_id'] = { S: OFFER.live };
  // A stray row in A's index: a history row that carries A's company and a due remove_on, under B's candidate. The job re-reads the
  // candidate by key (B's), so it must leave B's candidate alone (rule 3, AC-9).
  t[STATE]!.push(av({ PK: `CANDIDATE#${CID.bKeep}`, SK: 'STAGE#2026-02-01T08:00:00.000Z#zz99yy', tenant_id: A, remove_on: YESTERDAY, recordType: 'STAGE_HISTORY', candidateId: CID.bKeep }));
  // Who looked: the view log and an old salary audit row stay (D-REC-8.10).
  t[STATE]!.push(
    av({ PK: `TENANT#${A}#VIEWS#${CID.due}`, SK: `CANDIDATE_VIEWED#${WHO.r1.userId}#2948000`, tenant_id: A, person_id: WHO.r1.userId, kind: 'CANDIDATE_VIEWED', candidate_id: CID.due, at: '2026-01-20T08:00:00.000Z', view_expires_at: 1831000000 }),
    av({ PK: `TENANT#${A}#AUDIT`, SK: '2026-04-11T08:00:00.000Z#8c1d', tenant_id: A, person_id: WHO.r1.userId, kind: 'OFFER_SALARY_VIEWED', offer_id: OFFER.due, at: '2026-04-11T08:00:00.000Z' }),
  );
  // An unrelated guest link of another candidate (not linked from the due one).
  t[STATE]!.push(av({ PK: `SCORING_LINK#${LINK.otherGuest}`, SK: 'META', token_hash: LINK.otherGuest, interview_id: 'iv-rec08-other', candidate_id: CID.open, guest_email: 'other.guest@partner.example', tenant_id: A }));
  const s3: S3World = {
    [BUCKET]: [
      // The due candidate's signed letter: two versions, and an older file under the same offer with a delete marker on top.
      { Key: `${prefixOf(A, OFFER.due)}01LETTERAAAAAAAAAAAAAAAAAA`, VersionId: 'v-due-letter-1' },
      { Key: `${prefixOf(A, OFFER.due)}01LETTERAAAAAAAAAAAAAAAAAA`, VersionId: 'v-due-letter-2' },
      { Key: `${prefixOf(A, OFFER.due)}01LETTEROLDAAAAAAAAAAAAAAA`, VersionId: 'v-due-old-1' },
      { Key: `${prefixOf(A, OFFER.due)}01LETTEROLDAAAAAAAAAAAAAAA`, VersionId: 'v-due-old-marker', DeleteMarker: true },
      // An offer whose id starts with the due offer's id (another candidate): only the exact prefix, with its slash, may go.
      { Key: `${prefixOf(A, OFFER.dueSibling)}01LETTERBBBBBBBBBBBBBBBBBB`, VersionId: 'v-sibling-1' },
      { Key: `${prefixOf(A, OFFER.live)}01LETTERCCCCCCCCCCCCCCCCCC`, VersionId: 'v-live-1' },
      { Key: `${prefixOf(B, OFFER.bDue)}01LETTERDDDDDDDDDDDDDDDDDD`, VersionId: 'v-bdue-1' },
      // An employee document outside recruitment/.
      { Key: EMPLOYEE_DOC, VersionId: 'v-employee-doc-1' },
    ],
  };
  return { tables: t, s3 };
}

/** `n` due Not hired candidates of company A (AC-4's cap), each with one history row and one event. */
export function manyDue(n: number): { tables: Tables; s3: S3World } {
  const t = baseTables(6, 12);
  for (let i = 0; i < n; i++) {
    const id = cand(`MANY${String(i).padStart(3, '0')}`);
    NAMES[id] = `Many${i} Seed`;
    t[STATE]!.push(candidate(id, NAMES[id]!, A, 'NOT_HIRED', notHired(A, YESTERDAY)));
    const rows = candidateRows(id, A, null, false);
    t[STATE]!.push(...rows.state);
    t[EVENTS]!.push(...rows.events);
  }
  return { tables: t, s3: { [BUCKET]: [] } };
}

/** The rows of a table that belong to candidate `id` (its PK, its snapshot, its offers, its links), for "gone" and "unchanged" checks. */
export function rowsAbout(t: Tables, id: string): Record<string, any>[] {
  return rowsOf(t, STATE).filter((r) => r['PK'] === `CANDIDATE#${id}` || r['candidate_id'] === id || r['candidateId'] === id || String(r['SK']) === `CAND#${id}` || String(r['PK']).endsWith(`#OFFER_LIVE#${id}`));
}
/** A stable text of rows, for comparing before and after. */
export const snapshot = (rows: Record<string, any>[]) => rows.map((r) => JSON.stringify(Object.fromEntries(Object.entries(r).sort(([a], [b]) => (a < b ? -1 : 1))))).sort();
export const tombstonesOf = (t: Tables, tenant: string) => rowsOf(t, STATE).filter((r) => r['PK'] === `TENANT#${tenant}#REMOVED`);
export const removalRowsOf = (t: Tables, tenant?: string) => rowsOf(t, REMOVALS).filter((r) => tenant === undefined || r['PK'] === `TENANT#${tenant}`);
export { setting };
