/**
 * Child lock rec-06.2.4 (NH-289, REC-06.2 leftovers): what NH-289 adds that rec-06.2.spec.ts pinned.
 *
 * NH-289 makes resendInvite write the owner (user_sub) onto an employees row that has none, after a good invite: one UpdateItem on the employees
 * table that sets user_sub and nothing else. REC-06.2 AC-1, AC-5 and AC-6 said "no write to employees" for the workflow start, so each now leaves out
 * exactly that: the write "UpdateItem employees" (no PutItem, delete, batch or transaction), and a user_sub that appears on a row that had none.
 * Every other attribute of every row must still be as it was. nh-289.spec.ts AC-1 to AC-6 judge the owner write itself (only user_sub, the invite's own
 * sign-in, the row-exists, company and "no other owner" conditions, never on a refusal or for another company).
 */
type Attr = Record<string, unknown>;
type Row = Record<string, Attr>;

/** True only for NH-289's owner write as rec-06.2's `writes()` spells it ("<op> <table>"). */
export const isNh289OwnerWrite = (w: string): boolean => w === 'UpdateItem employees';

/** The employees rows after a run, with a user_sub taken out where the same row had none before: everything else stays to be compared. */
export function withoutNewOwners(after: Row[] | undefined, before: Row[] | undefined): Row[] {
  const had = new Map((before ?? []).map((r) => [JSON.stringify(r['employee_id']), r['user_sub'] !== undefined]));
  return (after ?? []).map((r) => {
    if (r['user_sub'] === undefined || had.get(JSON.stringify(r['employee_id'])) !== false) return r;
    const { user_sub: _owner, ...rest } = r;
    return rest;
  });
}

/**
 * REC-06.2 AC-8, AC-9 and the last line of AC-10 judge the change that BUILDS REC-06.2: the one that makes resendInvite start the workflow. From NH-289
 * on, other cards change lambda/resendInvite/ too, so "touches lambda/resendInvite/" is no longer enough: the change is REC-06.2's build only when the
 * base's resendInvite did not start the workflow yet.
 */
export const buildsRec062 = (changed: string[], baseResendInvite: string | null): boolean =>
  changed.some((f) => /^lambda\/resendInvite\//.test(f)) && !/StartExecutionCommand/.test(baseResendInvite ?? '');
