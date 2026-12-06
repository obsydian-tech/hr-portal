// NH-287 (INT-04.1): test support only, no application code. A preload (NODE_OPTIONS --import) for one Lambda run against REC-14's
// fake AWS (support/rec-14/fake-aws, unchanged), loaded after REC-15's clock, INT-01's race.mjs and INT-04's hooks.mjs (all unchanged).
// It changes nothing unless one of these is set:
//
//   INT041_SQS_FAIL_E4G = <n>
//       The first n SQS SendMessage tries whose message is an E4G throw (as a queue that did not answer), before INT-04's hook records
//       them, so INT-04's { service: 'int04', op: 'SendMessage' } lines hold only the messages that were queued. Each refused try is
//       recorded as { service: 'int041', op: 'SendMessageRefused', template }.
//   INT041_BREAK_TYPES_AFTER_WRITE = '1'
//       After the first TransactWriteItems that updates an INTERVIEW# row has been applied, every interview-types settings row the
//       store answers comes back with `types` as a text instead of a list (a copy; the stored row is unchanged). Reading it
//       fails with a TypeError where it is used without a guard. Each time is recorded as { service: 'int041', op: 'types-broken' }.
//       Before that write the rows answer as stored, so the run's own pre-write steps see good settings.
//   INT041_STEP_MS = <ms>
//       The fixed clock (REC15_NOW) moves forward that many milliseconds when the first DynamoDB GetItem of a SAGA row is sent, which
//       in the guest vote route is right after the link's own expiry was checked against the clock, and before the vote's write
//       time is taken. Recorded as { service: 'int041', op: 'clock-step', ms }.
const here = new URL('../rec-14/fake-aws/', import.meta.url);
const { calls } = await import(new URL('world.mjs', here).href);
const sqs = await import(new URL('client-sqs.mjs', here).href);
const dynamo = await import(new URL('client-dynamodb.mjs', here).href);

const failE4G = Number(process.env.INT041_SQS_FAIL_E4G ?? 0);
if (failE4G > 0) {
  let refused = 0;
  const inner = sqs.SQSClient.prototype.send;
  sqs.SQSClient.prototype.send = async function send(cmd) {
    let template;
    try { template = JSON.parse(cmd?.input?.MessageBody ?? '{}')?.template; } catch { /* not JSON */ }
    if (template === 'E4G' && refused < failE4G) {
      refused++;
      calls.push({ service: 'int041', op: 'SendMessageRefused', template });
      const e = new Error('zz-int041 queue did not answer');
      e.name = 'ServiceUnavailable';
      e.$fault = 'server';
      throw e;
    }
    return inner.call(this, cmd);
  };
}

const breakTypes = process.env.INT041_BREAK_TYPES_AFTER_WRITE === '1';
const step = Number(process.env.INT041_STEP_MS ?? 0);
if (breakTypes || step > 0) {
  let written = false;
  let stepped = false;
  const broken = (item) => {
    if (!item || item.configType?.S !== 'INTERVIEW_TYPES' || !item.data?.M) return item;
    calls.push({ service: 'int041', op: 'types-broken' });
    const copy = structuredClone(item);
    copy.data.M.types = { S: 'int041-broken' };
    return copy;
  };
  const inner = dynamo.DynamoDBClient.prototype.send;
  dynamo.DynamoDBClient.prototype.send = async function send(cmd) {
    if (step > 0 && !stepped && cmd?.op === 'GetItem' && cmd.input?.Key?.SK?.S === 'SAGA') {
      stepped = true;
      globalThis.__int041Step?.(step);
      calls.push({ service: 'int041', op: 'clock-step', ms: step });
    }
    const out = await inner.call(this, cmd);
    if (!breakTypes) return out;
    if (cmd?.op === 'TransactWriteItems' && (cmd.input?.TransactItems ?? []).some((t) => String(t.Update?.Key?.SK?.S ?? '').startsWith('INTERVIEW#'))) {
      written = true;
      return out;
    }
    if (!written) return out;
    if (out?.Items) return { ...out, Items: out.Items.map(broken) };
    if (out?.Item) return { ...out, Item: broken(out.Item) };
    return out;
  };
}

if (step > 0) {
  // A clock that can move: REC-15's fixed clock (same NOW), plus the step once it has happened.
  const base = Date.parse(process.env.REC15_NOW ?? '');
  const Fixed = globalThis.Date;
  const RealDate = Object.getPrototypeOf(Fixed) === Function.prototype ? Fixed : Object.getPrototypeOf(Fixed);
  let offset = 0;
  class SteppingDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(base + offset);
      else super(...args);
    }
    static now() { return base + offset; }
  }
  globalThis.Date = SteppingDate;
  globalThis.__int041Step = (ms) => { offset += ms; };
}
