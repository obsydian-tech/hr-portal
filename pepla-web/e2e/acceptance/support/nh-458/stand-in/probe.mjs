/** NH-458 (AC-11): requests a role should and should not allow, sent to the stand-in the way the functions send theirs. It proves the stand-in refuses. */
import { DynamoDBClient, GetItemCommand, PutItemCommand, QueryCommand, ScanCommand } from '@aws-sdk/client-dynamodb';

const db = new DynamoDBClient({});
const DESK = 'naleko-people-test-help-desk';
const CORE = 'naleko-people-test-core-people';
const verdict = async (command) => { try { await db.send(command); return 'ok'; } catch (e) { return e.name === 'AccessDeniedException' ? 'refused' : `${e.name}: ${e.message}`; } };
const get = (table, pk, sk) => new GetItemCommand({ TableName: table, Key: { pk: { S: pk }, sk: { S: sk } } });
const query = (table, field, value, more = {}) => new QueryCommand({ TableName: table, KeyConditionExpression: `${field} = :v`, ExpressionAttributeValues: { ':v': { S: value } }, ...more });

export async function probe(tenant) {
  const t = `TENANT#${tenant}#`;
  const someone = `${t}PERSON#emp-a`;
  const named = (fields) => ({ ProjectionExpression: fields, Select: 'SPECIFIC_ATTRIBUTES' });
  return {
    settings: await verdict(get(DESK, `${t}SETTINGS`, 'OPEN#ACTIVE')),
    question: await verdict(query(DESK, 'pk', `${t}Q#q-1`)),
    notes: await verdict(query(DESK, 'pk', `${t}QHR#q-1`)),
    upload: await verdict(get(DESK, `${t}UPLOADS`, 'UP#up-1')),
    bank: await verdict(query(CORE, 'pk', someone, named('pk, bank_account'))),
    noSelect: await verdict(query(CORE, 'pk', someone, { ProjectionExpression: 'pk, first_name' })),
    getPerson: await verdict(get(CORE, someone, 'PROFILE')),
    person: await verdict(query(CORE, 'pk', someone, named('pk, first_name'))),
    byDay: await verdict(query(DESK, 'day_pk', 'DAY#2027-01-05', { IndexName: 'by_day' })),
    byCompanyTenantKey: await verdict(query(CORE, 'tenant_id', `TENANT#${tenant}`, { IndexName: 'by_company', ...named('pk, first_name') })),
    mailBack: await verdict(new PutItemCommand({ TableName: DESK, Item: { pk: { S: `${t}MAIL` }, sk: { S: 'MAIL#x-1' } }, ReturnValues: 'ALL_OLD' })),
    scan: await verdict(new ScanCommand({ TableName: DESK })),
  };
}
