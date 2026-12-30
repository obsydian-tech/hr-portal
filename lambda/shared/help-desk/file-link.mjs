/**
 * NH-463 (HD-06): the links to a document's file, for staff and for HR. Its own file, so that helpDeskMe, which only gives links, takes in no other
 * call of the documents (the permission check counts every call of every file a function imports).
 */
import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { json } from '../hr-group.mjs';
import { notFound, ownsRow } from '../tenant.mjs';
import * as keys from './keys.mjs';

const PDF = 'application/pdf';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const db = new DynamoDBClient({});
const store = new S3Client({});

/** One row of this company, read for sure. documents.mjs reads with it too, so the check sees one read. */
export async function readOne(key, tenantId) {
  const out = await db.send(new GetItemCommand({ TableName: process.env.HELP_DESK_TABLE, Key: marshall(key), ConsistentRead: true }));
  const row = out.Item ? unmarshall(out.Item) : null;
  return row && ownsRow(row, tenantId) ? row : null;
}

// ---------------------------------------------------------------- the file links

const safe = (n) => String(n ?? 'document').replace(/[^A-Za-z0-9._ -]/g, '_') || 'document';
async function linkTo(tenantId, file) {
  if (typeof file.key !== 'string' || !file.key.startsWith(`help-desk/${tenantId}/`)) throw new Error('The file is not this company\'s');
  const pdf = file.type === PDF;
  const url = await getSignedUrl(store, new GetObjectCommand({ Bucket: process.env.UPLOAD_BUCKET, Key: file.key, ResponseContentType: pdf ? PDF : DOCX, ResponseContentDisposition: `${pdf ? 'inline' : 'attachment'}; filename="${safe(file.name)}"` }), { expiresIn: 300 });
  return json(200, { url, expires_in: 300 });
}
/** Staff: the file of the published version of an item the access check let them see. */
export async function staffFile({ tenantId, row }) {
  const v = await readOne(keys.itemVersion(tenantId, row.item_id, row.published_version), tenantId);
  return v?.file ? linkTo(tenantId, v.file) : notFound();
}
/** HR: the latest version, or ?version=n. */
export async function hrFile({ tenantId, id, query }) {
  const asked = query.version;
  if (asked !== undefined && !/^[1-9]\d{0,3}$/.test(asked)) return json(400, { error: 'BAD_QUERY' });
  const item = await readOne(keys.item(tenantId, id), tenantId);
  if (!item) return notFound();
  const n = asked === undefined ? item.version : Number(asked);
  if (n > item.version) return notFound();
  const v = await readOne(keys.itemVersion(tenantId, id, n), tenantId);
  return v?.file ? linkTo(tenantId, v.file) : notFound();
}
