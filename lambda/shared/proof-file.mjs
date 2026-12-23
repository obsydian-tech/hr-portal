/**
 * NH-435: the tag a proof file carries (unused, on-request, closed) and the one place a file is closed. The keep times are the bucket's
 * lifecycle rules in infra/s3.tf; nothing here deletes a file.
 */
import { GetObjectCommand, CopyObjectCommand, PutObjectTaggingCommand } from '@aws-sdk/client-s3';
import { log } from './person-requests.mjs';

export const TAG_KEY = 'proof';
export const tagText = (state) => `${TAG_KEY}=${state}`;

/** Set the file's tag set to exactly proof=<state>. Throws when S3 refuses. */
export const setTag = (s3, bucket, key, state) => s3.send(new PutObjectTaggingCommand({ Bucket: bucket, Key: key, Tagging: { TagSet: [{ Key: TAG_KEY, Value: state }] } }));

/** Set a tag back after a refused write: best effort, a failure is logged (no file name) and swallowed. */
export async function setTagBack(s3, bucket, key, state, ids) {
  try { await setTag(s3, bucket, key, state); } catch { log('PROOF_TAG_FAILED', ids); }
}

/**
 * Close the file after the request's write landed: one new current version on the same key, tagged proof=closed, same ContentType.
 * Lifecycle days count from an object's creation, so the copy makes the 30 days run from the day the request closed. Never throws.
 */
export async function closeProof(s3, bucket, key, ids) {
  try {
    const head = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key, Range: 'bytes=0-0' }));
    head.Body?.destroy?.();
    await s3.send(new CopyObjectCommand({
      Bucket: bucket, Key: key, CopySource: `${bucket}/${key.split('/').map(encodeURIComponent).join('/')}`, MetadataDirective: 'REPLACE', ContentType: head.ContentType, TaggingDirective: 'REPLACE', Tagging: tagText('closed'),
    }));
  } catch {
    log('PROOF_TAG_FAILED', ids);
  }
}

/** A name a file may carry: no control character, no format character (NH-431), 1 to 200 characters. */
export const BAD_NAME = /[\u0000-\u001f\u007f\p{Cf}]/u;
