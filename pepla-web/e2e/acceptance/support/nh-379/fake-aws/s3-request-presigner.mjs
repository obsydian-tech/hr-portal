// NH-435: copied from ../../nh-373/fake-aws (code added only, marked "NH-435": the link also records the Tagging the PutObject carries and the
// unhoistableHeaders option it was made with).
// REC-05: copied from ../../rec-14/fake-aws/s3-request-presigner.mjs (code added only: an upload link also records what the PUT is
// held to: its ContentType, ContentLength, ContentDisposition and Metadata, as the command was given them).
// The S3 URL signer: records the call and returns a made-up link that holds no credentials.
import { calls } from './world.mjs';
export async function getSignedUrl(_client, command, options = {}) {
  const { Bucket, Key, ResponseContentType, ResponseContentDisposition, ContentType, ContentLength, ContentDisposition, Metadata, Tagging } = command.input ?? {}; // NH-435: Tagging
  calls.push({
    service: 's3', op: 'presign:' + (command.op ?? command.constructor?.name), key: Key, bucket: Bucket, expiresIn: options.expiresIn, contentType: ResponseContentType, disposition: ResponseContentDisposition,
    putContentType: ContentType, putContentLength: ContentLength, putDisposition: ContentDisposition, putMetadata: Metadata, signableHeaders: options.signableHeaders ? [...options.signableHeaders] : undefined,
    putTagging: Tagging, unhoistableHeaders: options.unhoistableHeaders ? [...options.unhoistableHeaders] : undefined, // NH-435
  });
  const q = new URLSearchParams({ 'X-Amz-Expires': String(options.expiresIn ?? ''), 'X-Amz-Signature': 'be17fakesignature' });
  return `https://${Bucket}.s3.af-south-1.amazonaws.com/${encodeURI(Key ?? '')}?${q}`;
}
