// NH-478: test support only, no application code. A preload (NODE_OPTIONS --import) for one Lambda run against REC-14's fake AWS
// (support/rec-14/fake-aws, unchanged). With NH478_GONE = '<PK>' the state table's row <PK> / META is deleted just before the run's first
// transaction on that table reaches the fake, as if AWS had deleted it by its date between the handler's read and its save. The calls
// then hold one { service: 'nh478-gone', pk } line. Without the setting it does nothing.
const here = new URL('../rec-14/fake-aws/', import.meta.url);
const { calls } = await import(new URL('world.mjs', here).href);
const dynamo = await import(new URL('client-dynamodb.mjs', here).href);

const pk = process.env.NH478_GONE || '';
const STATE = process.env.STATE_TABLE_NAME || 'talent-flow-state';
let done = false;
const send = dynamo.DynamoDBClient.prototype.send;
dynamo.DynamoDBClient.prototype.send = async function nh478Send(cmd) {
  if (pk && !done && cmd?.op === 'TransactWriteItems' && (cmd.input?.TransactItems ?? []).some((t) => Object.values(t)[0]?.TableName === STATE)) {
    done = true;
    await send.call(this, new dynamo.DeleteItemCommand({ TableName: STATE, Key: { PK: { S: pk }, SK: { S: 'META' } } }));
    calls.push({ service: 'nh478-gone', pk });
  }
  return send.call(this, cmd);
};
