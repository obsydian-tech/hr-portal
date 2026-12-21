/**
 * NH-375 (ER-11): the finish step of an upload, shared by peopleUpload and peopleUploadSave. Idempotent: it ends the upload (and lets the
 * company upload again) only when every queued batch is counted, and does nothing otherwise or when it has already run.
 */
import * as db from './people-upload-db.mjs';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { currentKey, uploadKey } from './people-upload.mjs';

const log = (message, extra = {}) => console.log(JSON.stringify({ level: 'INFO', message, ...extra }));

/** Idempotent: when every queued batch is counted, the upload ends and the company may upload again. */
export async function finishIfDone(tenantId, uploadId, nowIso) {
  const got = await db.get(marshall({ pk: uploadKey(tenantId, uploadId), sk: 'UPLOAD' }));
  if (!got.Item) return;
  const u = unmarshall(got.Item);
  const done = u.done_batches instanceof Set ? u.done_batches.size : 0;
  if (u.status !== 'SAVING' || done < u.batches_total) return;
  const status = u.queued_rows < u.total ? 'STOPPED' : u.failed > 0 ? 'SAVED_WITH_PROBLEMS' : 'SAVED';
  const items = [
    { Update: { TableName: process.env.CORE_PEOPLE_TABLE, Key: marshall({ pk: uploadKey(tenantId, uploadId), sk: 'UPLOAD' }), ConditionExpression: '#s = :saving', UpdateExpression: 'SET #s = :s, finished_at = :now', ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: marshall({ ':saving': 'SAVING', ':s': status, ':now': nowIso }) } },
    { Update: { TableName: process.env.CORE_PEOPLE_TABLE, Key: marshall({ pk: currentKey(tenantId), sk: 'UPLOAD' }), ConditionExpression: 'upload_id = :u', UpdateExpression: 'SET running = :f', ExpressionAttributeValues: marshall({ ':u': uploadId, ':f': false }) } },
  ];
  try { await db.transact(items); } catch (e) {
    if (e?.name !== 'TransactionCanceledException') throw e;
    // A newer upload owns CURRENT: end only this upload's item.
    await db.update(({ ...items[0].Update })).catch((err) => { if (err?.name !== 'ConditionalCheckFailedException') throw err; });
  }
  log('UPLOAD_FINISHED', { upload_id: uploadId, status, saved: u.saved ?? 0, failed: u.failed ?? 0 });
}

