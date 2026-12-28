/**
 * Child lock int-03.1 (NH-478, spec onboarding-cards/specs/NH-478.md) for int-03.spec.ts AC-3, which pins each run to develop 7048cb9's
 * answer, rows and events. NH-478 adds one field to the row the REC-07 link route saves (run R0): `view_expires_at`, the field the table
 * deletes by, the same number as the row's `ttl` (the link's end, in whole seconds). Test support only, no application code.
 *
 * R0 must now carry exactly that field with exactly that value, and nothing else may differ. Where the field sits in the row does not
 * matter. Every other run is compared as before, so the field on any other row still fails.
 */
type Same = { rows?: string[]; [k: string]: unknown };
const FIELD = 'view_expires_at';
const LINK_ROW = /^(\+ talent-flow-state )(\{"PK":"SCORING_LINK#.*\})$/;
const editRow = (value: unknown, edit: (row: Record<string, unknown>) => Record<string, unknown>): unknown => {
  const v = structuredClone(value) as Same;
  if (Array.isArray(v?.rows)) v.rows = v.rows.map((r) => { const m = LINK_ROW.exec(r); return m ? m[1] + JSON.stringify(edit(JSON.parse(m[2]!))) : r; });
  return v;
};
/** R0 as recorded, with the one new field at the end of its row. */
export const int031Expected = (id: string, expected: unknown): unknown => (id === 'R0' ? editRow(expected, (row) => ({ ...row, [FIELD]: row['ttl'] })) : expected);
/** R0 as run, with the new field (when it is there) moved to the end of its row. */
export const int031Actual = (id: string, actual: unknown): unknown => (id === 'R0' ? editRow(actual, ({ [FIELD]: date, ...row }) => (date === undefined ? row : { ...row, [FIELD]: date })) : actual);
