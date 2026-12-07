// NH-345 (Today rows): test support only, no application code. A preload (NODE_OPTIONS --import) for one Lambda run against REC-14's fake
// AWS (support/rec-14/fake-aws, unchanged). It changes nothing unless NH345_FAIL_PK names a key.
//
//   NH345_FAIL_PK = <partition key>
//       Every DynamoDB GetItem whose key's PK is that value throws (after the fake has recorded it), the way the fake throws for world.fail:
//       an Error named ProvisionedThroughputExceededException. Every other call goes through. It works through the fake's own world.fail hook
//       (world.mjs failIfAsked), which runs after each call is recorded: the hook's `service` reads 'dynamodb' only while the call just
//       recorded is that GetItem. (The same way as support/nh-343/fail-saga.mjs.)
const here = new URL('../rec-14/fake-aws/', import.meta.url);
const { world, calls } = await import(new URL('world.mjs', here).href);

const target = process.env.NH345_FAIL_PK;
const plainOf = (v) => (v && typeof v === 'object' && 'S' in v ? v.S : v);
if (target) {
  world.fail = {
    get service() {
      const c = calls[calls.length - 1];
      const k = c?.input?.Key ?? {};
      const hit = c?.service === 'dynamodb' && c.op === 'GetItem' && plainOf(k.PK) === target;
      return hit ? 'dynamodb' : 'nh345-none';
    },
    message: 'zz-nh345 read failed for this row',
    name: 'ProvisionedThroughputExceededException',
  };
}
