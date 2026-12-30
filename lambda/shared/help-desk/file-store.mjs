/** NH-463 (HD-06): the reader's calls to the file store and the table, kept here so the permission check sees them and the shared unit tests can import the reader. */
import { gzipSync } from 'node:zlib';
import { DynamoDBClient, GetItemCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { ownsRow } from '../tenant.mjs';
import * as keys from './keys.mjs';

const db = new DynamoDBClient({});
const store = new S3Client({});

/** The upload's row of this company, read for sure; null when it is not there or is another company's. */
export async function readUpload(tenantId, id) {
  const out = await db.send(new GetItemCommand({ TableName: process.env.HELP_DESK_TABLE, Key: marshall(keys.upload(tenantId, id)), ConsistentRead: true }));
  const row = out.Item ? unmarshall(out.Item) : null;
  return ownsRow(row, tenantId) ? row : null;
}

/** The incoming file's bytes, or null when the store says there is no such file (this role may not list, so a missing file reads as "access denied"). */
export async function readIncoming(tenantId, id) {
  try {
    const got = await store.send(new GetObjectCommand({ Bucket: process.env.UPLOAD_BUCKET, Key: `help-desk-incoming/${tenantId}/${id}` }));
    return Buffer.from(await got.Body.transformToByteArray());
  } catch (e) {
    if (e?.name !== 'AccessDenied' && e?.name !== 'NoSuchKey' && e?.name !== 'AccessDeniedException') throw e;
    return null;
  }
}

/** Writes the checked bytes, never a second read, to the folder staff can be given files from, marked unused. */
export async function keepChecked(key, bytes, type) {
  await store.send(new PutObjectCommand({ Bucket: process.env.UPLOAD_BUCKET, Key: key, Body: bytes, ContentType: type, Tagging: 'helpdesk=unused' }));
}

/** The upload row and its word rows in one transaction, only if the upload is still WAITING. */
export async function saveChecked(tenantId, id, row, change, parts) {
  const TableName = process.env.HELP_DESK_TABLE;
  await db.send(new TransactWriteItemsCommand({
    TransactItems: [
      { Put: { TableName, Item: marshall({ ...row, ...change }), ConditionExpression: '#s = :w', ExpressionAttributeNames: { '#s': 'state' }, ExpressionAttributeValues: marshall({ ':w': 'WAITING' }) } },
      ...parts.map((p) => ({ Put: { TableName, Item: marshall({ ...keys.uploadWords(tenantId, id, p.part), tenant_id: tenantId, upload_id: id, ...p, words: gzipSync(p.words), expires_at: row.expires_at }) } })),
    ],
  }));
}
