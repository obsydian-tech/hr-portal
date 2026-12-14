/**
 * NH-372 step C (D-372.19): the names NH-370's personGet projection read before this card (NH-370 D-370.5, as merged in 050c26e3). Step C adds
 * exactly `address`, `emergency_contact` and `changed_by_name` to them and keeps every one.
 */
export const NH370_PROJECTION: readonly string[] = [
  'pk', 'sk', 'kind', 'tenant_id', 'first_name', 'last_name', 'preferred_name', 'status',
  'start_date', 'job_title', 'department', 'manager_name', 'location', 'work_type', 'staff_number', 'work_email',
  'phone', 'personal_email', 'date_of_birth', 'employee_id', 'version', 'end_date', 'leave_reason', 'source',
  'effective_from', 'effective_to', 'reason', 'currency', 'period', 'request_id', 'request_type', 'created_at',
  'request_status', 'field', 'changed_at', 'shown_by_name', 'id_number.last4', 'tax_number.last4', 'bank_account.last4',
];

/**
 * Child lock nh-370.6: what nh-370.spec.ts AC-3 and AC-4 set aside once step C is in, and nothing more. Each helper allows NH-372's
 * additions only as the whole D-372.19 set; a part of it, or anything else new, still counts against NH-370's checks.
 */
const STEP_C_NAMES = ['address', 'emergency_contact', 'changed_by_name'];
/** True when a resolved projection holds all three D-372.19 names (step C is in). */
export const nh372Projection = (names: readonly string[]): boolean => STEP_C_NAMES.every((n) => names.includes(n));
/** The projection without D-372.19's three names, only when all three are there. */
export const withoutNh372Names = (names: string[]): string[] => (nh372Projection(names) ? names.filter((n) => !STEP_C_NAMES.includes(n)) : names);
/** NH-370's "never" names, less `address` and `emergency_contact` once step C reads them (D-372.19). */
export const nh370Forbidden = (forbidden: string[], names: readonly string[]): string[] => (nh372Projection(names) ? forbidden.filter((n) => n !== 'address' && n !== 'emergency_contact') : forbidden);
/** The planted values the step C answer now holds by design: the home address line and the emergency contact's name (never in a log line). */
export const NH372_SHOWN = ['12 Long Street', 'Sipho Mokoena'];

type Body = { person?: Record<string, unknown>; emergency_contacts?: unknown; recent_changes?: Array<Record<string, unknown>>; [k: string]: unknown };
/** True when a personGet answer has exactly D-372.19's shape: person.address, a top-level emergency_contacts list of {name, relationship, phone}, `by` on every change. */
export function nh372Answer(b: Body): boolean {
  if (!b || typeof b !== 'object' || !b.person || !('address' in b.person) || !Array.isArray(b.emergency_contacts)) return false;
  const okContact = (c: unknown) => !!c && typeof c === 'object' && Object.keys(c as object).sort().join(',') === 'name,phone,relationship';
  const okBy = (c: Record<string, unknown>) => 'by' in c && (c['by'] === null || typeof c['by'] === 'string');
  return (b.emergency_contacts as unknown[]).every(okContact) && (b.recent_changes ?? []).every(okBy);
}
/** The answer as NH-370 gave it: D-372.19's three additions taken out, only when all of them are there in their shape. */
export function asBeforeNh372<T extends Body>(b: T): T {
  if (!nh372Answer(b)) return b;
  const { emergency_contacts: _e, ...rest } = b;
  const { address: _a, ...person } = b.person!;
  return { ...rest, person, recent_changes: (b.recent_changes ?? []).map(({ by: _b, ...c }) => c) } as unknown as T;
}
