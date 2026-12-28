/** NH-396 (W-396.14): a company that signed itself up has reached its invitations for the day. */
export const INVITE_LIMIT = 'You have sent 20 invitations today. You can send more tomorrow. After your call with us, this limit is lifted.';
export const inviteLimitRefusal = (status: number, body: { error?: unknown } | null | undefined): boolean => status === 429 && body?.error === 'INVITE_LIMIT';
