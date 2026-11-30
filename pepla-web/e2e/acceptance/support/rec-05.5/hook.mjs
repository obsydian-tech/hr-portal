// REC-05.5 (NH-328): a preload for one run of the hourly job (node --import, through NODE_OPTIONS, next to REC-15's clock). Test support
// only; no application code. It reads the support/rec-05 fake AWS and changes none of its files: it sets three things on the one fake
// world object that every fake client of the run shares (the world file was already read by ../rec-05/fake-aws/world.mjs).
//   REC055_PAGE        a Scan page size (world.pageSize), so a test can make every company and every table row its own page.
//   REC055_QPAGE       a Query page size (world.queryPageSize), so a test can make every offer row its own page.
//   REC055_FAIL        JSON { gsi2: "<GSI2PK value>" } or { companies: true }: a failure keyed on the call itself. It refuses, with the
//                      error name in REC055_FAIL_NAME (default ProvisionedThroughputExceededException), every DynamoDB Query that names
//                      IndexName GSI2 and holds that GSI2PK value in its key values, or every Scan of the companies table (TENANTS_TABLE).
//                      The call is recorded first, as every refused call is. The fake's own world.fail counts calls by operation only,
//                      and its denyReads cannot tell company A's offer rows from B's on the index, so the key is judged here.
import { calls, world } from '../rec-05/fake-aws/world.mjs';

const page = Number(process.env.REC055_PAGE);
if (Number.isInteger(page) && page > 0) world.pageSize = page;
const qpage = Number(process.env.REC055_QPAGE);
if (Number.isInteger(qpage) && qpage > 0) world.queryPageSize = qpage;

const rule = process.env.REC055_FAIL ? JSON.parse(process.env.REC055_FAIL) : null;
if (rule) {
  const values = (input) => Object.values(input?.ExpressionAttributeValues ?? {}).map((v) => (v && typeof v === 'object' ? v.S : v));
  const hit = (c) => {
    if (!c || c.service !== 'dynamodb') return false;
    if (rule.gsi2) return c.op === 'Query' && c.input?.IndexName === 'GSI2' && values(c.input).includes(rule.gsi2);
    if (rule.companies) return c.op === 'Scan' && c.table === process.env.TENANTS_TABLE;
    return false;
  };
  // failIfAsked (../rec-05/fake-aws/world.mjs) reads world.fail just after it records the call: the call it judges is the last one.
  world.fail = {
    get service() { return hit(calls[calls.length - 1]) ? 'dynamodb' : 'none'; },
    name: process.env.REC055_FAIL_NAME || 'ProvisionedThroughputExceededException',
    message: 'REC-05.5 planted read failure',
  };
}
