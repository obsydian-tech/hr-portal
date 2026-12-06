// NH-343 (G-19 draft titles): test support only, no application code. A preload (NODE_OPTIONS --import) for one Lambda run against
// REC-14's fake AWS (support/rec-14/fake-aws, unchanged). It changes nothing unless NH343_FAIL_SAGA names a candidate id.
//
//   NH343_FAIL_SAGA = <candidate id>
//       Every DynamoDB GetItem whose key is { PK: CANDIDATE#<id>, SK: SAGA } throws (after the fake has recorded it), the way the fake
//       throws for world.fail: an Error named ProvisionedThroughputExceededException whose message is FAIL_MESSAGE below. Every other call
//       goes through. It works through the fake's own world.fail hook (world.mjs failIfAsked), which runs after each call is recorded:
//       the hook's `service` reads 'dynamodb' only while the call just recorded is that GetItem.
const here = new URL('../rec-14/fake-aws/', import.meta.url);
const { world, calls } = await import(new URL('world.mjs', here).href);

const target = process.env.NH343_FAIL_SAGA;
const plainOf = (v) => (v && typeof v === 'object' && 'S' in v ? v.S : v);
if (target) {
  world.fail = {
    get service() {
      const c = calls[calls.length - 1];
      const k = c?.input?.Key ?? {};
      const hit = c?.service === 'dynamodb' && c.op === 'GetItem' && plainOf(k.PK) === `CANDIDATE#${target}` && plainOf(k.SK) === 'SAGA';
      return hit ? 'dynamodb' : 'nh343-none';
    },
    message: 'zz-nh343 read failed for this row',
    name: 'ProvisionedThroughputExceededException',
  };
}
