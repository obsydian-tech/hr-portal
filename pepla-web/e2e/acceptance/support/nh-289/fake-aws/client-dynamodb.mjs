// NH-289: the TEN-02 fake DynamoDB (../../ten-02/fake-aws/client-dynamodb.mjs), unchanged, with one thing added in front of it for an
// UpdateItem on the employees table (the owner write this card adds; resendInvite makes no other write to employees):
//   world.nh289.ownerWrite = 'denied'   -> AccessDeniedException (400), as a role without dynamodb:UpdateItem gets
//                            'throttle' -> ThrottlingException (400)
//                            'server'   -> InternalServerError (500)
//                            'hang'     -> never answers; ends only when the caller's abort signal fires (then an AbortError, as the SDK
//                                          throws). With no abort signal it never ends.
//   world.nh289.vanish = true           -> the row named by the Key is deleted just before the write is judged, as if it went between
//                                          the route's read and its write (the write's own condition then decides).
// The call is recorded first in every case, with the options it was sent with (`abortSignal` true when the caller passed one).
import * as ten02 from '../../ten-02/fake-aws/client-dynamodb.mjs';
import { world, calls, awsError } from '../../ten-02/fake-aws/world.mjs';

export * from '../../ten-02/fake-aws/client-dynamodb.mjs';

const ownerWrite = (cmd) => cmd?.op === 'UpdateItem' && cmd?.input?.TableName === 'employees';

function failure(mode) {
  if (mode === 'denied') return awsError('AccessDeniedException', 'User is not authorized to perform: dynamodb:UpdateItem on resource: table/employees');
  if (mode === 'throttle') return awsError('ThrottlingException', 'Rate of requests exceeds the allowed throughput.');
  const e = awsError('InternalServerError', 'fake DynamoDB: UpdateItem on employees is unavailable');
  e.$fault = 'server';
  e.$metadata = { httpStatusCode: 500 };
  return e;
}

export class DynamoDBClient extends ten02.DynamoDBClient {
  async send(cmd, options) {
    const plan = world.nh289 ?? {};
    if (!ownerWrite(cmd)) return super.send(cmd, options);
    if (plan.vanish) {
      const rows = world.tables['employees'] ?? [];
      const at = rows.findIndex((r) => JSON.stringify(r['employee_id']) === JSON.stringify(cmd.input?.Key?.['employee_id']));
      if (at >= 0) rows.splice(at, 1);
      calls.push({ service: 'nh289', op: 'vanished', employeeId: cmd.input?.Key?.['employee_id']?.S ?? null });
    }
    if (!plan.ownerWrite) {
      calls.push({ service: 'nh289', op: 'owner-write-options', abortSignal: !!options?.abortSignal });
      return super.send(cmd, options);
    }
    await new Promise((r) => setImmediate(r));
    calls.push({ service: 'dynamodb', op: 'UpdateItem', table: 'employees', input: cmd.input, abortSignal: !!options?.abortSignal });
    if (plan.ownerWrite !== 'hang') throw failure(plan.ownerWrite);
    const signal = options?.abortSignal;
    return new Promise((_resolve, reject) => {
      if (!signal) return; // never answers
      const stop = () => {
        const e = new Error('Request aborted');
        e.name = 'AbortError';
        reject(e);
      };
      if (signal.aborted) stop();
      else signal.addEventListener('abort', stop, { once: true });
    });
  }
}
