/**
 * NH-373 (ER-09): POST /v1/me/requests/proof-link. A 15-minute signed link that lets the signed-in employee put one proof file into their own
 * person-requests/ folder. The link binds the file's type and size. Nothing is written to any table; the prefix is never uploads/, so no OCR runs.
 */
import { randomBytes } from 'node:crypto';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { requireTenant } from '../shared/tenant.mjs';
import { refuseWhilePaused } from '../shared/paused.mjs';
import { employeeOnly, findMe, noStore } from '../shared/my-details.mjs';
import { ALLOWED_CONTENT_TYPES, LINK_EXPIRES_IN, MAX_FILE_SIZE, parseBody } from '../shared/upload-link.mjs';
import { FAILED, REQUEST_TYPES, json, log, namesSomeone, proofKey } from '../shared/person-requests.mjs';
import { BAD_NAME, tagText } from '../shared/proof-file.mjs';

const s3 = new S3Client({ region: 'af-south-1', requestChecksumCalculation: 'WHEN_REQUIRED' });
const ddb = new DynamoDBClient({});
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
const newProofId = () => `prf_${[...randomBytes(26)].map((b) => B32[b & 31]).join('')}`;
const FIELDS = ['request_type', 'fileName', 'contentType', 'fileSize'];

export const handler = async (event) => {
  const { claims, refusal: notEmployee } = employeeOnly(event);
  if (notEmployee) return notEmployee;
  const { tenantId, refusal } = requireTenant(event);
  if (refusal) return noStore(refusal);
  const paused = refuseWhilePaused(event);
  if (paused) return noStore(paused);
  const parsed = parseBody(event);
  const raw = parsed.ok ? parsed.value : undefined;
  const named = namesSomeone(raw) ?? namesSomeone(event.queryStringParameters);
  if (named) return json(400, { error: 'NOT_ALLOWED', fields: [named] });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return json(400, { error: `Missing required fields: ${FIELDS.join(', ')}` });
  const absent = FIELDS.filter((k) => raw[k] === undefined || raw[k] === null || raw[k] === '');
  if (absent.length) return json(400, { error: `Missing required fields: ${absent.join(', ')}` });
  const { request_type: type, fileName, contentType, fileSize } = raw;
  if (!REQUEST_TYPES.includes(type)) return json(400, { error: `request_type must be one of: ${REQUEST_TYPES.join(', ')}` });
  if (typeof fileName !== 'string' || fileName.length < 1 || fileName.length > 200) return json(400, { error: 'fileName must be text of 1 to 200 characters' });
  if (BAD_NAME.test(fileName)) return json(400, { error: 'NOT_ALLOWED', fields: ['fileName'] });
  if (typeof contentType !== 'string' || !ALLOWED_CONTENT_TYPES.includes(contentType)) return json(400, { error: `Unsupported contentType. Allowed: PDF, JPG or PNG up to 10 MB. Allowed types: ${ALLOWED_CONTENT_TYPES.join(', ')}` });
  if (typeof fileSize !== 'number' || !Number.isInteger(fileSize) || fileSize < 1 || fileSize > MAX_FILE_SIZE) return json(400, { error: `fileSize must be a whole number of bytes from 1 to ${MAX_FILE_SIZE} (10 MB)` });
  try {
    const me = await findMe(ddb, tenantId, claims.sub);
    if (me.refusal) return me.refusal;
    const proofId = newProofId();
    const url = await getSignedUrl(s3, new PutObjectCommand({ Bucket: process.env.UPLOAD_BUCKET, Key: proofKey(tenantId, me.personId, proofId), ContentType: contentType, ContentLength: fileSize, Tagging: tagText('unused') }), {
      expiresIn: LINK_EXPIRES_IN, signableHeaders: new Set(['content-type', 'content-length', 'x-amz-tagging']), unhoistableHeaders: new Set(['x-amz-tagging']),
    });
    log('PROOF_LINK_MADE', { tenant_id: tenantId, person_id: me.personId, request_type: type });
    return json(200, { url, proof_id: proofId, expiresIn: LINK_EXPIRES_IN, headers: { 'Content-Type': contentType, 'x-amz-tagging': tagText('unused') } });
  } catch (err) {
    console.error(JSON.stringify({ level: 'ERROR', message: 'PROOF_LINK_FAILED', name: err?.name }));
    return json(500, FAILED);
  }
};
